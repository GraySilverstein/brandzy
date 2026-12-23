import React, { useEffect, useState } from "react";
import RequireAuth from "../members/RequireAuth";
import { useMember } from "../../hooks/members/useMember";
import BrandzyProfilePanel from "./BrandzyProfilePanel";

type TabKey =
  | "overview"
  | "profile"
  | "brain"
  | "campaigns"
  | "creative"
  | "products"
  | "briefs"
  | "analytics"
  | "governance"
  | "integrations"
  | "billing"
  | "settings"
  | "jobs";

function WorkspaceInner() {
  const { member } = useMember();
  const [tab, setTab] = useState<TabKey>("overview");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [briefs, setBriefs] = useState<any[]>([]);
  const [govRecords, setGovRecords] = useState<any[]>([]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [supportedJobTypes, setSupportedJobTypes] = useState<string[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [opportunities, setOpportunities] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [intelligence, setIntelligence] = useState<any>(null);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [orgSettings, setOrgSettings] = useState<any>(null);

  // Forms
  const [campaignTitle, setCampaignTitle] = useState("");
  const [campaignChannel, setCampaignChannel] = useState("Instagram");
  const [campaignObjective, setCampaignObjective] = useState("");
  const [campaignBudget, setCampaignBudget] = useState("25000");

  const [brainPrompt, setBrainPrompt] = useState("");
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);

  const [assetTitle, setAssetTitle] = useState("");
  const [assetCopy, setAssetCopy] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const [prodTitle, setProdTitle] = useState("");
  const [prodSku, setProdSku] = useState("");
  const [prodPrice, setProdPrice] = useState("1499");
  const [prodQty, setProdQty] = useState("25");

  const [govTitle, setGovTitle] = useState("");
  const [govType, setGovType] = useState("asci_disclosure");
  const [govRisk, setGovRisk] = useState("low");

  const [intProvider, setIntProvider] = useState("shopify");
  const [intDomain, setIntDomain] = useState("");

  const [settingsName, setSettingsName] = useState("");
  const [settingsCurrency, setSettingsCurrency] = useState<"INR" | "USD">("INR");

  const [jobType, setJobType] = useState("growth_brief");

  async function refreshAll() {
    setErrorMsg(null);
    const urls: Array<[string, (d: any) => void]> = [
      ["/api/campaigns", (d) => setCampaigns(d.campaigns || [])],
      ["/api/brief", (d) => setBriefs(d.briefs || [])],
      ["/api/governance", (d) => setGovRecords(d.records || [])],
      [
        "/api/conversations",
        (d) => {
          setConversations(d.conversations || []);
          if (!activeConvId && d.conversations?.[0]?.id) setActiveConvId(d.conversations[0].id);
        },
      ],
      [
        "/api/jobs",
        (d) => {
          setJobs(d.jobs || []);
          setSupportedJobTypes(d.supportedJobTypes || []);
        },
      ],
      ["/api/discovery", (d) => setReports(d.reports || [])],
      ["/api/creative", (d) => setAssets(d.assets || [])],
      ["/api/products", (d) => setProducts(d.products || [])],
      ["/api/analytics", (d) => setAnalytics(d.summary || null)],
      ["/api/opportunities", (d) => setOpportunities(d.opportunities || [])],
      ["/api/integrations", (d) => setIntegrations(d.integrations || [])],
      ["/api/intelligence", (d) => setIntelligence(d)],
      ["/api/entitlements", (d) => setEntitlements(d)],
      [
        "/api/settings",
        (d) => {
          setOrgSettings(d);
          if (d?.name) setSettingsName(d.name);
          if (d?.currency === "USD" || d?.currency === "INR") setSettingsCurrency(d.currency);
        },
      ],
    ];

    await Promise.all(
      urls.map(async ([u, setter]) => {
        try {
          const r = await fetch(u);
          if (r.ok) setter(await r.json());
        } catch {
          // keep graceful empty state per tab
        }
      })
    );
  }

  useEffect(() => {
    refreshAll().catch(() => {});
  }, []);

  async function postJson(url: string, body: unknown, method = "POST") {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
    return data;
  }

  async function handleAction(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setNotice(null);
    setErrorMsg(null);
    try {
      const msg = await fn();
      setNotice(msg);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Operation failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleMediaUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile) return;
    await handleAction("upload", async () => {
      const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const prep = await postJson("/api/media/upload-url", {
        fileName: safeName,
        mimeType: uploadFile.type || "image/png",
        sizeBytes: uploadFile.size,
        title: assetTitle || safeName,
      });
      const putRes = await fetch(prep.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": uploadFile.type || "application/octet-stream" },
        body: uploadFile,
      });
      if (!putRes.ok) throw new Error(`Direct upload failed (${putRes.status})`);
      const uploadedJson = await putRes.json().catch(() => ({}));
      const mediaUrl = uploadedJson?.file?.url || "";
      const mediaFileId = uploadedJson?.file?.id || "";
      if (mediaUrl) {
        await postJson("/api/creative", { id: prep.assetId, mediaUrl, mediaFileId }, "PATCH");
      }
      setUploadFile(null);
      setAssetTitle("");
      return `Uploaded ${safeName} directly to Wix Media Manager.`;
    });
  }

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "profile", label: "Profile & Voice" },
    { key: "brain", label: "Brain" },
    { key: "campaigns", label: "Campaigns" },
    { key: "creative", label: "Creative Studio" },
    { key: "products", label: "Products" },
    { key: "briefs", label: "Briefs" },
    { key: "analytics", label: "Analytics" },
    { key: "governance", label: "Governance" },
    { key: "integrations", label: "Integrations" },
    { key: "billing", label: "Billing & Privacy" },
    { key: "settings", label: "Settings" },
    { key: "jobs", label: "Jobs" },
  ];

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];

  return (
    <div className="space-y-6">
      <div className="brandzy-glass flex flex-col justify-between gap-4 rounded-2xl p-6 sm:flex-row sm:items-center">
        <div>
          <p className="eyebrow">Phase 3 Command Workspace</p>
          <h1 className="mt-1 text-2xl font-medium text-[#EDE5D8] sm:text-3xl">
            {orgSettings?.name || `Welcome${member?.displayName ? `, ${member.displayName}` : ""}`}
          </h1>
          <p className="mt-1 text-xs text-[#A6A096]">
            Verified org membership · {entitlements?.planTier || "discovery_free"} · {entitlements?.role || "member"} · 23 Wix Data collections
          </p>
        </div>
        <button type="button" onClick={refreshAll} className="brandzy-btn-secondary text-sm">
          Refresh Workspace
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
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
      {errorMsg && (
        <div className="rounded-xl border border-red-400/35 bg-red-950/40 px-4 py-3 text-sm text-red-200">
          {errorMsg}
        </div>
      )}

      {tab === "overview" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Campaigns", value: campaigns.length, sub: `${campaigns.filter((c) => c.approvalStatus !== "approved").length} pending approval` },
              { label: "Creative Assets", value: assets.length, sub: "Wix Media Manager + copy" },
              { label: "Products", value: products.length, sub: "Tenant-scoped catalog" },
              { label: "AI Credits", value: intelligence?.creditBalance ?? 0, sub: `Gemini: ${intelligence?.providers?.gemini?.configured ? "ready" : "unset"}` },
            ].map((s) => (
              <div key={s.label} className="brandzy-glass-soft rounded-2xl p-5">
                <p className="text-xs uppercase tracking-widest text-[#C6A47E]">{s.label}</p>
                <p className="mt-2 text-3xl font-bold text-[#EDE5D8]">{s.value}</p>
                <p className="mt-1 text-xs text-[#A6A096]">{s.sub}</p>
              </div>
            ))}
          </div>
          <div className="brandzy-glass-soft grid gap-4 rounded-2xl p-6 md:grid-cols-3 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wider text-[#C6A47E]">Discovery Reports</p>
              <p className="mt-1 text-[#EDE5D8]">{reports.length} saved</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-[#C6A47E]">Governance Ledger</p>
              <p className="mt-1 text-[#EDE5D8]">{govRecords.length} hashed record(s)</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-[#C6A47E]">Nemotron Critic</p>
              <p className="mt-1 text-[#EDE5D8]">{intelligence?.providers?.nemotronCritic?.enabled ? "Enabled" : "Disabled (opt-in)"}</p>
            </div>
          </div>
        </div>
      )}

      {tab === "profile" && (
        <BrandzyProfilePanel
          onNotice={(m) => { setNotice(m); refreshAll().catch(() => {}); }}
          onError={(m) => setErrorMsg(m || null)}
        />
      )}

      {tab === "brain" && (
        <div className="brandzy-glass space-y-4 rounded-2xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-medium text-[#EDE5D8]">Business Brain</h2>
              <p className="text-xs text-[#A6A096]">
                Gemini orchestration via Wix Secrets Manager · Polling transport over `BrandzyConversations`
              </p>
            </div>
            <span className="rounded-full border border-[#C6A47E]/35 px-3 py-1 text-[11px] uppercase text-[#C6A47E]">
              {intelligence?.providers?.gemini?.configured ? "Gemini Ready" : "Key Unset"}
            </span>
          </div>
          <div className="max-h-80 space-y-3 overflow-y-auto rounded-xl border border-border/70 bg-[#050407]/55 p-4">
            {!activeConv?.messages?.length ? (
              <p className="text-sm text-[#A6A096]">Ask a strategic question grounded in your workspace records.</p>
            ) : (
              activeConv.messages.map((m: any, i: number) => (
                <div key={i} className={`rounded-xl px-4 py-3 text-sm ${m.role === "user" ? "ml-auto max-w-[85%] bg-[#987654]/20 border border-[#C6A47E]/30" : "mr-auto max-w-[90%] bg-white/5 border border-border/60"}`}>
                  <p className="mb-1 text-[10px] uppercase tracking-wider text-[#A6A096]">{m.role}{m.provider ? ` · ${m.provider}` : ""}</p>
                  <p className="text-[#EDE5D8]">{m.text}</p>
                </div>
              ))
            )}
          </div>
          <form onSubmit={(e) => {
            e.preventDefault();
            if (!brainPrompt.trim()) return;
            handleAction("brain", async () => {
              const d = await postJson("/api/conversations", { conversationId: activeConvId, prompt: brainPrompt });
              setActiveConvId(d.conversation?.id);
              setBrainPrompt("");
              return d.liveAi ? "Gemini response recorded." : "Context snapshot recorded (configure GEMINI_API_KEY for live model replies).";
            });
          }} className="flex flex-col gap-3 sm:flex-row">
            <input value={brainPrompt} onChange={(e) => setBrainPrompt(e.target.value)} placeholder="Ask Business Brain…" className="brandzy-input flex-1" />
            <button type="submit" disabled={busy === "brain"} className="brandzy-btn-primary text-sm">{busy === "brain" ? "Thinking…" : "Ask Brain"}</button>
          </form>
        </div>
      )}

      {tab === "campaigns" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={(e) => {
            e.preventDefault();
            handleAction("campaign", async () => {
              await postJson("/api/campaigns", { title: campaignTitle, channel: campaignChannel, objective: campaignObjective, budgetInr: Number(campaignBudget) || 0 });
              setCampaignTitle(""); setCampaignObjective("");
              return "Campaign drafted in pending_review.";
            });
          }} className="brandzy-glass space-y-4 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Draft Campaign Plan</h2>
            <input required value={campaignTitle} onChange={(e) => setCampaignTitle(e.target.value)} placeholder="Campaign title" className="brandzy-input" />
            <div className="grid gap-3 sm:grid-cols-2">
              <select value={campaignChannel} onChange={(e) => setCampaignChannel(e.target.value)} className="brandzy-input">
                <option>Instagram</option><option>Meta Ads</option><option>Google Search</option><option>Email Lifecycle</option><option>WhatsApp</option><option>Content SEO</option>
              </select>
              <input type="number" min={0} value={campaignBudget} onChange={(e) => setCampaignBudget(e.target.value)} className="brandzy-input" placeholder="Budget (INR)" />
            </div>
            <textarea required rows={3} value={campaignObjective} onChange={(e) => setCampaignObjective(e.target.value)} placeholder="Objective & outcome" className="brandzy-input" />
            <button type="submit" disabled={busy === "campaign"} className="brandzy-btn-primary text-sm">Save Draft</button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            {campaigns.length === 0 ? (
              <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">No campaigns yet.</div>
            ) : campaigns.map((c) => (
              <div key={c.id} className="brandzy-glass-soft rounded-2xl p-5">
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-[#C6A47E]">{c.channel} · v{c.planVersion}</p>
                    <h3 className="text-lg font-medium text-[#EDE5D8]">{c.title}</h3>
                    <p className="text-sm text-[#A6A096]">{c.objective}</p>
                  </div>
                  <span className="rounded-full border border-border px-3 py-1 text-xs uppercase text-[#EDE5D8] h-fit">{c.approvalStatus}</span>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                  <span className="text-sm text-[#D9D3C7]">₹{Math.round((c.budgetMinor || 0) / 100).toLocaleString("en-IN")}</span>
                  <div className="flex gap-2">
                    {c.approvalStatus !== "approved" && (
                      <button type="button" onClick={() => handleAction(c.id, async () => { await postJson("/api/campaigns", { id: c.id, action: "approve" }, "PATCH"); return "Campaign approved."; })} className="brandzy-btn-primary px-3 py-1 text-xs">Approve</button>
                    )}
                    <button type="button" onClick={() => handleAction(c.id, async () => { await postJson("/api/campaigns", { id: c.id, action: "reject" }, "PATCH"); return "Campaign rejected."; })} className="brandzy-btn-secondary px-3 py-1 text-xs">Reject</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "creative" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <form onSubmit={handleMediaUpload} className="brandzy-glass space-y-3 rounded-2xl p-6">
              <h2 className="text-lg font-medium text-[#EDE5D8]">Upload to Wix Media Manager</h2>
              <p className="text-xs text-[#A6A096]">Direct upload via `@wix/media` `generateFileUploadUrl` (max 10 MB, no binaries in CMS).</p>
              <input value={assetTitle} onChange={(e) => setAssetTitle(e.target.value)} placeholder="Asset title" className="brandzy-input" />
              <input type="file" onChange={(e) => setUploadFile(e.target.files?.[0] || null)} className="brandzy-input text-xs" />
              <button type="submit" disabled={!uploadFile || busy === "upload"} className="brandzy-btn-primary text-sm">Upload File</button>
            </form>
            <form onSubmit={(e) => {
              e.preventDefault();
              handleAction("copy", async () => {
                await postJson("/api/creative", { title: assetTitle || "Ad Copy Draft", assetType: "copy", copyText: assetCopy });
                setAssetTitle(""); setAssetCopy("");
                return "Creative copy draft saved in pending_review.";
              });
            }} className="brandzy-glass-soft space-y-3 rounded-2xl p-6">
              <h3 className="text-base font-medium text-[#EDE5D8]">Draft Ad Copy</h3>
              <textarea required rows={3} value={assetCopy} onChange={(e) => setAssetCopy(e.target.value)} placeholder="Campaign copy…" className="brandzy-input" />
              <button type="submit" disabled={busy === "copy"} className="brandzy-btn-secondary text-sm">Save Copy Draft</button>
            </form>
          </div>
          <div className="space-y-3 lg:col-span-7">
            {assets.length === 0 ? (
              <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">No creative assets yet.</div>
            ) : assets.map((a) => (
              <div key={a.id} className="brandzy-glass-soft rounded-2xl p-5">
                <div className="flex justify-between gap-2">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-[#C6A47E]">{a.assetType} · {a.provider}</p>
                    <h3 className="text-base font-medium text-[#EDE5D8]">{a.title}</h3>
                  </div>
                  <span className="rounded-full border border-border px-2.5 py-0.5 text-[11px] uppercase">{a.approvalStatus}</span>
                </div>
                {a.copyText && <p className="mt-2 text-sm text-[#D9D3C7]">{a.copyText}</p>}
                {a.mediaUrl && <a href={a.mediaUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-[#C6A47E] underline">Open Wix Media URL</a>}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "products" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={(e) => {
            e.preventDefault();
            handleAction("prod", async () => {
              await postJson("/api/products", { title: prodTitle, sku: prodSku, priceInr: Number(prodPrice) || 0, inventoryQty: Number(prodQty) || 0 });
              setProdTitle(""); setProdSku("");
              return "Product added to BrandzyProducts.";
            });
          }} className="brandzy-glass space-y-3 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Add Product</h2>
            <input required value={prodTitle} onChange={(e) => setProdTitle(e.target.value)} placeholder="Product title" className="brandzy-input" />
            <input value={prodSku} onChange={(e) => setProdSku(e.target.value)} placeholder="SKU" className="brandzy-input" />
            <div className="grid grid-cols-2 gap-3">
              <input type="number" min={0} value={prodPrice} onChange={(e) => setProdPrice(e.target.value)} placeholder="Price (INR)" className="brandzy-input" />
              <input type="number" min={0} value={prodQty} onChange={(e) => setProdQty(e.target.value)} placeholder="Qty" className="brandzy-input" />
            </div>
            <button type="submit" disabled={busy === "prod"} className="brandzy-btn-primary text-sm">Save Product</button>
          </form>
          <div className="space-y-3 lg:col-span-7">
            {products.length === 0 ? <div className="brandzy-glass-soft rounded-2xl p-6 text-sm text-[#A6A096]">No products yet.</div> : products.map((p) => (
              <div key={p.id} className="brandzy-glass-soft flex items-center justify-between rounded-2xl p-4">
                <div>
                  <p className="font-medium text-[#EDE5D8]">{p.title}</p>
                  <p className="text-xs text-[#A6A096]">SKU: {p.sku || "—"} · Source: {p.source} · Stock: {p.inventoryQty}</p>
                </div>
                <span className="font-semibold text-[#C6A47E]">₹{Math.round((p.priceMinor || 0) / 100).toLocaleString("en-IN")}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "briefs" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-medium text-[#EDE5D8]">Growth Briefs</h2>
            <button type="button" disabled={busy === "brief"} onClick={() => handleAction("brief", async () => { await postJson("/api/brief", {}); return "Growth Brief assembled."; })} className="brandzy-btn-primary text-sm">Assemble Brief</button>
          </div>
          {briefs.map((b) => (
            <div key={b.id} className="brandzy-glass-soft rounded-2xl p-6 space-y-2">
              <div className="flex justify-between"><h3 className="text-lg font-medium text-[#EDE5D8]">{b.title}</h3><span className="text-xs text-[#C6A47E]">{b.evidenceCount} evidence items</span></div>
              <p className="text-sm text-[#D9D3C7]">{b.summary}</p>
              <ul className="list-disc pl-5 text-sm text-[#A6A096]">{b.recommendations.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
            </div>
          ))}
        </div>
      )}

      {tab === "analytics" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="brandzy-glass-soft rounded-2xl p-5"><p className="text-xs uppercase text-[#C6A47E]">Mirrored Orders</p><p className="mt-2 text-2xl font-bold">{analytics?.ordersCount ?? 0}</p></div>
            <div className="brandzy-glass-soft rounded-2xl p-5"><p className="text-xs uppercase text-[#C6A47E]">Total Revenue</p><p className="mt-2 text-2xl font-bold">₹{Math.round((analytics?.totalRevenueMinor || 0) / 100).toLocaleString("en-IN")}</p></div>
            <div className="brandzy-glass-soft rounded-2xl p-5"><p className="text-xs uppercase text-[#C6A47E]">Planned Ad Budget</p><p className="mt-2 text-2xl font-bold">₹{Math.round((analytics?.plannedBudgetMinor || 0) / 100).toLocaleString("en-IN")}</p></div>
            <div className="brandzy-glass-soft rounded-2xl p-5"><p className="text-xs uppercase text-[#C6A47E]">AI Tokens Used</p><p className="mt-2 text-2xl font-bold">{analytics?.totalAiTokens ?? 0}</p></div>
          </div>
          <div className="brandzy-glass-soft rounded-2xl p-6 space-y-3">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Scored Opportunities ({opportunities.length})</h2>
            {opportunities.length === 0 ? <p className="text-sm text-[#A6A096]">Run a `reasoning_scheduled_scan` job to generate opportunities.</p> : opportunities.map((o) => (
              <div key={o.id} className="rounded-xl border border-border/60 p-4">
                <div className="flex justify-between"><span className="font-medium text-[#EDE5D8]">{o.title}</span><span className="text-xs text-[#C6A47E]">Score {o.priorityScore}</span></div>
                <p className="mt-1 text-xs text-[#A6A096]">{o.rationale}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "governance" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={(e) => {
            e.preventDefault();
            handleAction("gov", async () => {
              await postJson("/api/governance", { title: govTitle, recordType: govType, riskLevel: govRisk });
              setGovTitle("");
              return "Governance record hashed (SHA-256) and stored.";
            });
          }} className="brandzy-glass space-y-3 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Log Governance Record</h2>
            <input required value={govTitle} onChange={(e) => setGovTitle(e.target.value)} placeholder="Assessment title" className="brandzy-input" />
            <select value={govType} onChange={(e) => setGovType(e.target.value)} className="brandzy-input">
              <option value="asci_disclosure">ASCI Disclosure</option><option value="dpdp_consent">DPDP Consent</option><option value="price_claim_check">Price Claim Check</option><option value="data_retention">Data Retention</option><option value="audit_event">Audit Event</option>
            </select>
            <select value={govRisk} onChange={(e) => setGovRisk(e.target.value)} className="brandzy-input">
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </select>
            <button type="submit" disabled={busy === "gov"} className="brandzy-btn-primary text-sm">Record Evidence</button>
          </form>
          <div className="space-y-3 lg:col-span-7">
            {govRecords.map((r) => (
              <div key={r.id} className="brandzy-glass-soft rounded-2xl p-4">
                <div className="flex justify-between"><span className="font-medium text-[#EDE5D8]">{r.title}</span><span className="text-xs uppercase text-[#C6A47E]">{r.riskLevel}</span></div>
                <p className="mt-1 truncate font-mono text-[11px] text-[#A6A096]">sha256: {r.appendOnlyHash}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "integrations" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={(e) => {
            e.preventDefault();
            handleAction("integ", async () => {
              await postJson("/api/integrations", { provider: intProvider, storeDomain: intDomain });
              setIntDomain("");
              return `Integration metadata saved for ${intProvider}. Add webhook secrets in Wix Secrets Manager.`;
            });
          }} className="brandzy-glass space-y-3 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Register Connector</h2>
            <select value={intProvider} onChange={(e) => setIntProvider(e.target.value)} className="brandzy-input">
              <option value="shopify">Shopify</option><option value="razorpay">Razorpay</option><option value="paddle">Paddle</option><option value="brevo">Brevo Email</option><option value="meta">Meta Ads</option><option value="instagram">Instagram</option>
            </select>
            <input value={intDomain} onChange={(e) => setIntDomain(e.target.value)} placeholder="Store domain (e.g. myshop.myshopify.com)" className="brandzy-input" />
            <button type="submit" disabled={busy === "integ"} className="brandzy-btn-primary text-sm">Save Connector</button>
          </form>
          <div className="space-y-3 lg:col-span-7">
            {integrations.map((i) => (
              <div key={i.id} className="brandzy-glass-soft flex justify-between rounded-2xl p-4">
                <div><p className="font-medium uppercase text-[#EDE5D8]">{i.provider}</p><p className="text-xs text-[#A6A096]">{i.storeDomain || "No domain"} · {i.verificationStatus}</p></div>
                <span className="text-xs text-[#C6A47E]">{i.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "billing" && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="brandzy-glass rounded-2xl p-6 space-y-3">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Wix Pricing Plans Entitlement</h2>
            <p className="text-sm text-[#D9D3C7]">Tier: <strong>{entitlements?.planTier || "discovery_free"}</strong></p>
            <p className="text-xs text-[#A6A096]">Active Wix Orders: {entitlements?.activeWixOrders?.length || 0} · Billing Orders: {entitlements?.billingOrdersCount || 0}</p>
            <a href="/plans" className="brandzy-btn-primary text-sm inline-flex">Manage Plan</a>
          </div>
          <div className="brandzy-glass-soft rounded-2xl p-6 space-y-3">
            <h2 className="text-lg font-medium text-[#EDE5D8]">DPDP Privacy Controls</h2>
            <p className="text-xs text-[#A6A096]">Export your tenant-scoped operational records or enqueue a DPDP erasure review job.</p>
            <div className="flex flex-wrap gap-3">
              <a href="/api/privacy" target="_blank" rel="noreferrer" className="brandzy-btn-secondary text-sm">Export JSON</a>
              <button type="button" onClick={() => handleAction("erasure", async () => { await postJson("/api/privacy", {}); return "DPDP erasure review job queued."; })} className="brandzy-btn-secondary text-sm">Request Erasure</button>
            </div>
          </div>
        </div>
      )}

      {tab === "settings" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          handleAction("settings", async () => {
            await postJson("/api/settings", { name: settingsName, displayCurrency: settingsCurrency }, "PATCH");
            return "Organization settings saved.";
          });
        }} className="brandzy-glass max-w-xl space-y-4 rounded-2xl p-6">
          <h2 className="text-lg font-medium text-[#EDE5D8]">Organization Settings</h2>
          <input value={settingsName} onChange={(e) => setSettingsName(e.target.value)} placeholder="Workspace name" className="brandzy-input" />
          <select value={settingsCurrency} onChange={(e) => setSettingsCurrency(e.target.value as "INR" | "USD")} className="brandzy-input">
            <option value="INR">INR (₹)</option><option value="USD">USD ($)</option>
          </select>
          <button type="submit" disabled={busy === "settings"} className="brandzy-btn-primary text-sm">Save Settings</button>
        </form>
      )}

      {tab === "jobs" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form onSubmit={(e) => {
            e.preventDefault();
            handleAction("job", async () => {
              await postJson("/api/jobs", { jobType, payload: { source: "workspace_ui" } });
              return `Queued ${jobType}. Trigger POST /api/jobs?action=run via external cron.`;
            });
          }} className="brandzy-glass space-y-3 rounded-2xl p-6 lg:col-span-5">
            <h2 className="text-lg font-medium text-[#EDE5D8]">Enqueue Job (14 Types)</h2>
            <select value={jobType} onChange={(e) => setJobType(e.target.value)} className="brandzy-input">
              {(supportedJobTypes.length ? supportedJobTypes : ["growth_brief", "governance_freshness", "reasoning_scheduled_scan"]).map((jt) => <option key={jt} value={jt}>{jt}</option>)}
            </select>
            <button type="submit" disabled={busy === "job"} className="brandzy-btn-primary text-sm">Queue Job</button>
          </form>
          <div className="space-y-3 lg:col-span-7">
            {jobs.map((j) => (
              <div key={j.id} className="brandzy-glass-soft flex items-center justify-between rounded-2xl p-4">
                <div>
                  <p className="text-sm font-medium text-[#EDE5D8]">{j.jobType}</p>
                  <p className="text-xs text-[#A6A096]">Attempts: {j.attempts}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-[#C6A47E]/40 px-2.5 py-0.5 text-xs uppercase text-[#C6A47E]">{j.status}</span>
                  {(j.status === "queued" || j.status === "retrying") && (
                    <button type="button" onClick={() => handleAction(j.id, async () => { await postJson("/api/jobs?action=resume", { id: j.id }); return `Executed ${j.jobType}.`; })} className="brandzy-btn-secondary px-2.5 py-1 text-xs">Run</button>
                  )}
                </div>
              </div>
            ))}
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
