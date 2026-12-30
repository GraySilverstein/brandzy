import React, { useRef, useState } from "react";
import { validateLeadInput } from "../../lib/lead-validation";

interface Props {
  serviceSlug: string;
  serviceTitle: string;
  statusLabel: string;
}

/**
 * Real Wix-backed service enquiry form posting directly to POST /api/leads
 * (BrandzyLeads). Mirrors HomepageLeadForm validation, dedupe lock, and honest
 * server-confirmation semantics.
 */
export default function ServiceEnquiryForm({ serviceSlug, serviceTitle, statusLabel }: Props) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [brandName, setBrandName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [message, setMessage] = useState("");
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
      const source = `service:${serviceSlug}`.slice(0, 60);
      const composedMessage = `[Service: ${serviceTitle} | Status: ${statusLabel}]\n${message.trim()}`.slice(0, 1500);
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          brandName: brandName.trim(),
          websiteUrl: websiteUrl.trim(),
          message: composedMessage,
          source,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.error || `Could not submit enquiry (HTTP ${res.status}). Please try again.`);
        return;
      }
      setDone(data.message || "Thanks — your service enquiry has been recorded.");
      setName("");
      setEmail("");
      setBrandName("");
      setWebsiteUrl("");
      setMessage("");
    } catch {
      setError("Network error while saving your enquiry. Please check your connection and try again.");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div
        className="bz-glow-panel rounded-2xl border border-white/15 bg-[#0a0a0a] p-7 sm:p-8"
        role="status"
        aria-live="polite"
      >
        <p className="eyebrow text-[#F5F2EC]">Enquiry Recorded</p>
        <h3 className="mt-2 font-heading text-2xl font-semibold text-white">{done}</h3>
        <p className="mt-2 text-sm text-white/65">
          Your enquiry for <strong className="text-white">{serviceTitle}</strong> was saved directly to Wix Data CMS (
          <code className="rounded bg-white/8 px-1.5 py-0.5 text-xs text-[#F5F2EC]">BrandzyLeads</code>).
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href="/discovery" className="brandzy-btn-primary text-sm">
            Run Business Discovery
          </a>
          <button
            type="button"
            onClick={() => setDone(null)}
            className="brandzy-btn-secondary text-sm"
          >
            Send another enquiry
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
        <p className="eyebrow">Service Enquiry</p>
        <h3 className="mt-1.5 font-heading text-xl font-semibold text-white">
          Enquire about {serviceTitle}
        </h3>
        <p className="mt-1 text-xs text-white/55">
          Current capability status: <strong className="text-[#F5F2EC]">{statusLabel}</strong>. Requests persist directly to Brandzy CMS (<code className="text-white/70">BrandzyLeads</code>).
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm" htmlFor={`svc-name-${serviceSlug}`}>
          <span className="mb-1.5 block font-medium text-white/80">Name *</span>
          <input
            id={`svc-name-${serviceSlug}`}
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
        <label className="block text-sm" htmlFor={`svc-email-${serviceSlug}`}>
          <span className="mb-1.5 block font-medium text-white/80">Work email *</span>
          <input
            id={`svc-email-${serviceSlug}`}
            type="email"
            required
            maxLength={180}
            disabled={busy}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@brand.com"
            autoComplete="email"
            className="brandzy-input disabled:opacity-60"
          />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm" htmlFor={`svc-brand-${serviceSlug}`}>
          <span className="mb-1.5 block font-medium text-white/80">Brand / Company</span>
          <input
            id={`svc-brand-${serviceSlug}`}
            type="text"
            maxLength={140}
            disabled={busy}
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            placeholder="Your Brand"
            className="brandzy-input disabled:opacity-60"
          />
        </label>
        <label className="block text-sm" htmlFor={`svc-url-${serviceSlug}`}>
          <span className="mb-1.5 block font-medium text-white/80">Website URL</span>
          <input
            id={`svc-url-${serviceSlug}`}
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
      </div>

      <label className="block text-sm" htmlFor={`svc-msg-${serviceSlug}`}>
        <span className="mb-1.5 block font-medium text-white/80">Goals &amp; scope</span>
        <textarea
          id={`svc-msg-${serviceSlug}`}
          rows={3}
          maxLength={1200}
          disabled={busy}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={`Share what you'd like to accomplish with ${serviceTitle}.`}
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

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="submit" disabled={busy} className="brandzy-btn-primary">
          {busy ? "Submitting enquiry…" : "Submit Service Enquiry"}
        </button>
        <a href="/discovery" className="brandzy-btn-secondary text-sm">
          Or Run Free Discovery
        </a>
      </div>
    </form>
  );
}
