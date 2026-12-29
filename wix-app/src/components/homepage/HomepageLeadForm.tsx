import React, { useRef, useState } from "react";
import { validateLeadInput } from "../../lib/lead-validation";

export default function HomepageLeadForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current) return;

    const validationError = validateLeadInput({ name, email, websiteUrl });
    if (validationError) {
      setError(validationError);
      return;
    }

    inFlightRef.current = true;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          websiteUrl: websiteUrl.trim(),
          source: "homepage_cta",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.error || `Could not save your request (HTTP ${res.status}). Please try again.`);
        return;
      }
      setDone(data.message || "Thanks — your request has been recorded.");
      setName("");
      setEmail("");
      setWebsiteUrl("");
    } catch {
      setError("Network error while saving your request. Please check your connection and try again.");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="bz-glow-panel rounded-2xl border border-white/15 bg-[#0a0a0a] p-6 sm:p-8" role="status" aria-live="polite">
        <p className="eyebrow text-[#F5F2EC]">Confirmed</p>
        <h3 className="mt-2 font-heading text-xl font-semibold text-white">{done}</h3>
        <p className="mt-2 text-sm text-white/65">
          Saved directly to Wix Data CMS (<code className="rounded bg-white/8 px-1.5 py-0.5 text-xs text-[#F5F2EC]">BrandzyLeads</code>).
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a href="/discovery" className="brandzy-btn-primary text-sm">
            Start Business Discovery
          </a>
          <button
            type="button"
            onClick={() => setDone(null)}
            className="brandzy-btn-secondary text-sm"
          >
            Submit another
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bz-glow-panel space-y-4 rounded-2xl border border-white/12 bg-[#0a0a0a] p-6 sm:p-8"
      noValidate
    >
      <div>
        <p className="eyebrow">Request Onboarding Access</p>
        <p className="mt-1.5 text-sm text-white/60">
          Leave your site details to be saved directly in Brandzy's Wix-backed intake queue.
        </p>
      </div>

      <label className="block text-sm" htmlFor="home-lead-name">
        <span className="mb-1.5 block font-medium text-white/80">Name *</span>
        <input
          id="home-lead-name"
          name="name"
          type="text"
          required
          minLength={2}
          maxLength={120}
          disabled={busy}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your full name"
          autoComplete="name"
          className="brandzy-input disabled:opacity-60"
        />
      </label>

      <label className="block text-sm" htmlFor="home-lead-email">
        <span className="mb-1.5 block font-medium text-white/80">Email *</span>
        <input
          id="home-lead-email"
          name="email"
          type="email"
          required
          maxLength={180}
          disabled={busy}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@yourbrand.com"
          autoComplete="email"
          className="brandzy-input disabled:opacity-60"
        />
      </label>

      <label className="block text-sm" htmlFor="home-lead-url">
        <span className="mb-1.5 block font-medium text-white/80">Website URL</span>
        <input
          id="home-lead-url"
          name="websiteUrl"
          type="url"
          maxLength={240}
          disabled={busy}
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          placeholder="https://yourbrand.com"
          autoComplete="url"
          className="brandzy-input disabled:opacity-60"
        />
      </label>

      {error && (
        <div
          className="rounded-xl border border-red-400/35 bg-red-950/35 px-4 py-2.5 text-sm text-red-200"
          role="alert"
        >
          {error}
        </div>
      )}

      <button type="submit" disabled={busy} className="brandzy-btn-primary w-full">
        {busy ? "Saving request…" : "Send Details"}
      </button>

      <p className="text-[11.5px] leading-relaxed text-white/45">
        Submitted details are stored solely in Brandzy's Wix Data intake table (<code className="text-white/60">BrandzyLeads</code>) for onboarding follow-up. No automated marketing emails are sent. Use{" "}
        <a href="/contact" className="underline decoration-white/25 underline-offset-2 hover:text-white/75">
          Contact
        </a>{" "}
        for data requests.
      </p>
    </form>
  );
}
