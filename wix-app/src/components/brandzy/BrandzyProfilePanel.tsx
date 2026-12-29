import React, { useEffect, useState } from "react";

export default function BrandzyProfilePanel({
  onNotice,
  onError,
}: {
  onNotice: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [brandName, setBrandName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [industry, setIndustry] = useState("D2C E-commerce");
  const [positioning, setPositioning] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [strategyObjective, setStrategyObjective] = useState("");
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [voiceResult, setVoiceResult] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.profile) {
          setBrandName(d.profile.brandName || "");
          setWebsiteUrl(d.profile.websiteUrl || "");
          setIndustry(d.profile.industry || "D2C E-commerce");
          setPositioning(d.profile.positioning || "");
          setTargetAudience(d.profile.targetAudience || "");
        }
      })
      .catch(() => {});
  }, []);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy("profile");
    onError("");
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandName, websiteUrl, industry, positioning, targetAudience }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to save profile");
      onNotice("Business profile saved to Wix Data CMS (`BrandzyBusinessProfiles`).");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  async function generateStrategy(e: React.FormEvent) {
    e.preventDefault();
    setBusy("strategy");
    onError("");
    try {
      const res = await fetch("/api/strategy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objective: strategyObjective, horizonDays: 90, useAi: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Strategy generation failed");
      setStrategyObjective("");
      onNotice(`Strategy brief saved (${data?.strategy?.aiStatus || "draft"}). Check the Briefs tab.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Strategy failed");
    } finally {
      setBusy(null);
    }
  }

  async function transcribeVoice(e: React.FormEvent) {
    e.preventDefault();
    if (!voiceFile) return;
    setBusy("voice");
    onError("");
    setVoiceResult(null);
    try {
      const form = new FormData();
      form.append("file", voiceFile);
      form.append("consent", String(voiceConsent));
      const res = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Voice error (${res.status})`);
      setVoiceResult(`[${data.languageCode}] ${data.transcript}`);
      onNotice("Voice note transcribed via Sarvam AI Saaras and saved to Business Brain.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Transcription failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <form onSubmit={saveProfile} className="brandzy-glass space-y-4 rounded-2xl p-6 lg:col-span-7">
        <div>
          <p className="eyebrow">Tenant Profile</p>
          <h2 className="mt-1.5 text-xl font-semibold text-white">Business Profile</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <input required value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Brand name" className="brandzy-input" />
          <input type="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} placeholder="https://yourbrand.com" className="brandzy-input" />
        </div>
        <input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Industry" className="brandzy-input" />
        <textarea rows={2} value={positioning} onChange={(e) => setPositioning(e.target.value)} placeholder="Brand positioning" className="brandzy-input" />
        <textarea rows={2} value={targetAudience} onChange={(e) => setTargetAudience(e.target.value)} placeholder="Target audience" className="brandzy-input" />
        <button type="submit" disabled={busy === "profile"} className="brandzy-btn-primary text-sm">
          {busy === "profile" ? "Saving…" : "Save Profile"}
        </button>
      </form>

      <div className="space-y-6 lg:col-span-5">
        <form onSubmit={generateStrategy} className="brandzy-glass-soft space-y-3 rounded-2xl p-6">
          <h3 className="text-lg font-semibold text-white">90-Day Strategy Generator</h3>
          <textarea required rows={2} value={strategyObjective} onChange={(e) => setStrategyObjective(e.target.value)} placeholder="Primary 90-day growth objective" className="brandzy-input" />
          <button type="submit" disabled={busy === "strategy"} className="brandzy-btn-primary text-sm">
            {busy === "strategy" ? "Generating…" : "Generate Strategy Brief"}
          </button>
        </form>

        <form onSubmit={transcribeVoice} className="brandzy-glass-soft space-y-3 rounded-2xl p-6">
          <h3 className="text-lg font-semibold text-white">Voice Note (Sarvam Auto-Detect)</h3>
          <p className="text-xs text-white/60">Supports English, Hindi &amp; Indian code-switching without pre-selecting language.</p>
          <input type="file" accept="audio/*" onChange={(e) => setVoiceFile(e.target.files?.[0] || null)} className="brandzy-input text-xs" />
          <label className="flex items-start gap-2 text-xs text-white/80">
            <input type="checkbox" checked={voiceConsent} onChange={(e) => setVoiceConsent(e.target.checked)} className="mt-0.5 accent-[#D5D0C8]" />
            <span>I consent to sending this audio clip for server-side transcription via Sarvam AI.</span>
          </label>
          <button type="submit" disabled={!voiceFile || busy === "voice"} className="brandzy-btn-secondary text-sm">
            {busy === "voice" ? "Transcribing…" : "Transcribe Audio"}
          </button>
          {voiceResult && <p className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-[#EDE5D8]">{voiceResult}</p>}
        </form>
      </div>
    </div>
  );
}
