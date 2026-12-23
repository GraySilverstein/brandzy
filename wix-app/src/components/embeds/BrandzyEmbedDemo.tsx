import React, { useState } from "react";
import SafeEmbed from "./SafeEmbed";

const SAFE_HTML_SAMPLE = `<div style="display:flex;flex-direction:column;gap:14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:rgba(255,255,255,0.48);">
    Approved Static HTML Block
  </div>
  <h3 style="margin:0;font-size:20px;font-weight:600;color:#ffffff;letter-spacing:-0.02em;">
    Zero-script sandboxed announcement card
  </h3>
  <p style="margin:0;font-size:14px;color:rgba(245,242,236,0.72);max-width:56ch;">
    Rendered inside an isolated iframe with <code>sandbox=""</code> and an inline CSP
    (<code>default-src 'none'; script-src 'none'; connect-src 'none'</code>). It cannot
    run JavaScript, make network requests, or read Brandzy authentication state.
  </p>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;">
    <span style="padding:5px 12px;border-radius:9999px;border:1px solid rgba(255,255,255,0.16);font-size:12px;color:#f5f2ec;">No scripts</span>
    <span style="padding:5px 12px;border-radius:9999px;border:1px solid rgba(255,255,255,0.16);font-size:12px;color:#f5f2ec;">No cookies</span>
    <span style="padding:5px 12px;border-radius:9999px;border:1px solid rgba(255,255,255,0.16);font-size:12px;color:#f5f2ec;">No parent DOM</span>
  </div>
</div>`;

type DemoCase = "safe-html" | "blocked-script" | "blocked-ssrf" | "blocked-host" | "blocked-scheme";

const DEMO_CASES: ReadonlyArray<{ key: DemoCase; label: string; description: string }> = [
  {
    key: "safe-html",
    label: "Safe Static HTML",
    description: "Valid static markup rendered inside sandbox=\"\" with strict CSP.",
  },
  {
    key: "blocked-script",
    label: "Blocked <script>",
    description: "Unsafe script injection rejected before any iframe mounts.",
  },
  {
    key: "blocked-ssrf",
    label: "Blocked Private IP",
    description: "SSRF guard rejects loopback and RFC1918 targets.",
  },
  {
    key: "blocked-host",
    label: "Blocked Host",
    description: "Unapproved external domain rejected against the allowlist.",
  },
  {
    key: "blocked-scheme",
    label: "Blocked javascript:",
    description: "Non-HTTPS schemes are refused immediately.",
  },
];

export default function BrandzyEmbedDemo() {
  const [selected, setSelected] = useState<DemoCase>("safe-html");

  return (
    <div className="space-y-5">
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label="Embed security verification cases"
      >
        {DEMO_CASES.map((c) => {
          const active = c.key === selected;
          return (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelected(c.key)}
              className={`bz-tab border ${
                active
                  ? "is-active border-transparent"
                  : "border-white/12 bg-[#080808] text-white/65 hover:text-white"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      <p className="text-sm text-white/60">
        {DEMO_CASES.find((c) => c.key === selected)?.description}
      </p>

      {selected === "safe-html" && (
        <SafeEmbed
          id="demo-safe-html"
          title="Approved Static HTML Block"
          mode="html"
          html={SAFE_HTML_SAMPLE}
          initialHeight={275}
          caption="Live srcDoc render inside sandbox='' with default-src 'none'; script-src 'none'; connect-src 'none'."
        />
      )}

      {selected === "blocked-script" && (
        <SafeEmbed
          id="demo-blocked-script"
          title="Script Injection Test"
          mode="html"
          html={`<div>Hello<script>alert('xss')</script></div>`}
          caption="Rejected client-side and server-side by validateAndSanitizeEmbedHtml()."
        />
      )}

      {selected === "blocked-ssrf" && (
        <SafeEmbed
          id="demo-blocked-ssrf"
          title="Private IP SSRF Test"
          mode="url"
          src="https://127.0.0.1/internal"
          caption="Rejected by normalizeAndValidateUrl() SSRF guard."
        />
      )}

      {selected === "blocked-host" && (
        <SafeEmbed
          id="demo-blocked-host"
          title="Unapproved Host Test"
          mode="url"
          src="https://untrusted-example.invalid/widget"
          caption="Rejected because host is not listed in APPROVED_EMBED_HOSTS."
        />
      )}

      {selected === "blocked-scheme" && (
        <SafeEmbed
          id="demo-blocked-scheme"
          title="Non-HTTPS Scheme Test"
          mode="url"
          src="javascript:alert(document.cookie)"
          caption="Only explicit https:// URLs pass validateEmbedUrl()."
        />
      )}
    </div>
  );
}
