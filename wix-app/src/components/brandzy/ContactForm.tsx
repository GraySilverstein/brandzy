import React, { useState } from "react";

export default function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [brandName, setBrandName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, brandName, websiteUrl, message, source: "contact_page" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Could not submit your request.");
        return;
      }
      setDone(data.message || "Request saved.");
      setName("");
      setEmail("");
      setBrandName("");
      setWebsiteUrl("");
      setMessage("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="brandzy-glass rounded-2xl p-8 text-center">
        <p className="eyebrow">Received</p>
        <h2 className="mt-2 text-2xl font-semibold text-white">{done}</h2>
        <p className="mt-2 text-sm text-white/65">
          Saved securely to Brandzy CMS (<code className="rounded bg-white/8 px-1.5 py-0.5 text-[#EDE5D8]">BrandzyLeads</code>).
        </p>
        <button type="button" onClick={() => setDone(null)} className="brandzy-btn-secondary mt-6 text-sm">
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="brandzy-glass space-y-5 rounded-2xl p-6 sm:p-8">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Full name *</span>
          <input required value={name} onChange={(e) => setName(e.target.value)} className="brandzy-input" placeholder="Aarav Mehta" />
        </label>
        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Work email *</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="brandzy-input" placeholder="you@brand.com" />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Brand name</span>
          <input value={brandName} onChange={(e) => setBrandName(e.target.value)} className="brandzy-input" placeholder="Your Brand" />
        </label>
        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Website</span>
          <input type="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} className="brandzy-input" placeholder="https://yourbrand.com" />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1.5 block text-white/80">How can Brandzy help?</span>
        <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} className="brandzy-input" placeholder="Tell us about your growth goals, store platform, or onboarding needs." />
      </label>
      {error && (
        <div className="rounded-xl border border-red-400/30 bg-red-950/35 px-4 py-2.5 text-sm text-red-200">{error}</div>
      )}
      <button type="submit" disabled={busy} className="brandzy-btn-primary">
        {busy ? "Submitting…" : "Request Access"}
      </button>
    </form>
  );
}
