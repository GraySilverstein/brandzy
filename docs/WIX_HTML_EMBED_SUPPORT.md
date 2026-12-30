# Wix HTML Embed & Custom HTML Block Support — Brandzy (Wix Headless)

## 1. Executive Verdict

**Traditional Wix Editor HTML iFrame elements (`HtmlComponent` / `$w("#html1")`) are NOT supported on Wix Headless (`EDITORLESS`).**

However, Brandzy's Wix Headless environment (`siteId: ac972c51-9426-4c61-a052-840eade9a4f9`, Free plan, Astro 7 + React 19) **does** support two distinct mechanisms—with very different scopes and security boundaries:

| Mechanism | Live Status on Brandzy | Scope | Isolation | Appropriate Use |
|---|---|---|---|---|
| **Wix Editor HTML iFrame** (`$w` / drag-and-drop) | **Unsupported** (`EDITORLESS`) | Per-page (Editor only) | Editor-managed iframe | Not available on Headless sites. |
| **Wix Custom Embeds API** (`embeds/v1/custom-embeds`) | **Live** (`GET` verified `HTTP 200`, `count: 0`) | **Site-wide only** (`pageFilter` is read-only) | **NONE** — injected directly into parent DOM | Audited site-wide scripts (analytics, verification meta tags, consent-aware snippets) managed in Wix Dashboard → Custom Code. |
| **Wix Marketing Tags API** (`marketing/v2/tags`) | **Premium Required** (`428 NOT_A_PREMIUM_SITE` on Free tier) | Site-wide only | Parent DOM + consent | Native GA4 / GTM / Meta Pixel IDs after upgrading to a Premium plan. |
| **Brandzy `<SafeEmbed />`** (`src/components/embeds/SafeEmbed.tsx`) | **Live · Recommended** | **Any page or section** | **Strict iframe `sandbox` + CSP** | Page-specific custom HTML blocks (`mode="html"`) and approved third-party HTTPS widgets (`mode="url"`). |

---

## 2. Primary Source Verification

1. **Live API verification on Brandzy (`ac972c51-9426-4c61-a052-840eade9a4f9`):**
   - `GET https://www.wixapis.com/embeds/v1/custom-embeds` → `HTTP 200 OK`:
     ```json
     {"customEmbeds":[],"pagingMetadata":{"count":0,"cursors":{},"hasNext":false}}
     ```
   - `POST https://www.wixapis.com/embeds/v1/custom-embeds` accepts `position` (`HEAD`, `BODY_START`, `BODY_END`), `enabled`, `loadOnce`, `domain`, and `embedData: { category, html }`.
   - Categories: `ESSENTIAL`, `FUNCTIONAL`, `ANALYTICS`, `ADVERTISING`, `DATA_TO_THIRD_PARTY`.
2. **`@wix/astro` runtime integration (already enabled):**
   - `wix-app/astro.config.mjs` enables `wix({ htmlEmbeds: { skipStaticSeoTagsOnItemPages: true } })`.
   - Installed middleware (`node_modules/@wix/astro/build/dependencies/astro-html-embeds/backend-runtime/html-embeds.mjs`) intercepts every `text/html` SSR response (excluding `/_wix/*`), calls `scripts.listSiteScripts(...)` from `@wix/headless-site-assets`, and streams `HEAD`, `BODY_START`, and `BODY_END` fragments directly into the HTML response.
   - Because `pageFilter` is read-only in Wix's Custom Embeds API, Wix's own docs explicitly instruct placing page-specific widgets directly inside the relevant page component rather than in Custom Embeds.
3. **Live HTTP security headers checked on `https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com/`:**
   - `strict-transport-security: max-age=31556952`
   - `x-content-type-options: nosniff`
   - **No default `Content-Security-Policy` or `X-Frame-Options` header is emitted by Wix Headless hosting.**
   - Consequence: iframe sandboxing, URL allowlisting, SSRF checks, and strict `postMessage` verification inside `<SafeEmbed />` are essential defense-in-depth controls.
4. **Wix Apps Embedded Scripts (`POST /apps/v1/scripts`):**
   - Requires a registered app embedded-script extension (`componentId` GUID) and `SCOPE.DC-APPS.MANAGE-EMBEDDED-SCRIPTS`. Also injects directly into the site DOM, so it is unsuitable for arbitrary tenant/user HTML.

---

## 3. Restrictions & Security Matrix

| Concern | `embeds/v1/custom-embeds` (Site-Wide) | `<SafeEmbed mode="html" />` (Static Block) | `<SafeEmbed mode="url" />` (Cross-Origin URL) |
|---|---|---|---|
| **JavaScript execution** | Full parent-page JS execution | **Blocked** (`sandbox=""` + `script-src 'none'`) | Runs inside isolated cross-origin iframe only |
| **Iframe sandboxing** | None (raw DOM injection) | **`sandbox=""`** (strictest possible) | `allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation` (no `allow-top-navigation`; `allow-same-origin` refused if same-origin) |
| **CSP** | Inherits parent document (no default Wix CSP) | Inline `<meta>` CSP: `default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; media-src https:; frame-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none';` | Governed by third-party origin; parent cannot inject CSP inside remote origin |
| **External scripts** | Allowed (dangerous if untrusted) | **Rejected** (`<script>`, `<iframe>`, `<object>`, `<embed>`, `<link>`, `<meta>`, `<base>`, `<form>`, `@import`, `on*=`, `javascript:` all blocked) | Only within approved HTTPS allowlist (`APPROVED_EMBED_HOSTS`; `www.google.com` locked to `/maps/embed`) |
| **Responsive sizing** | Manual CSS/DOM | `initialHeight` / container `width: 100%` | `aspectRatio` (`16/9`, `4/3`, `1/1`) or clamped `postMessage` resize (`120–2400px`) |
| **Cross-origin `postMessage`** | Unregulated parent window | Disabled (no scripts execute) | Strictly validated: `event.source === iframe.contentWindow`, exact `event.origin === expectedOrigin` (never `*` or `null`), `channel: "brandzy:embed"`, `version: 1`, matching `embedId`, clamped height |
| **Access to tokens / Wix secrets** | **Risk:** can read DOM, cookies, storage, and client APIs | **None** — opaque null origin, zero JS, zero network | **None** — cross-origin isolated, `referrerPolicy="no-referrer"`, no credentials forwarded |

---

## 4. Brandzy Implementation

- **Validation & protocol library:** [`wix-app/src/lib/embeds.ts`](../wix-app/src/lib/embeds.ts)
  - `validateEmbedUrl()` — explicit `https://` enforcement, reuses `normalizeAndValidateUrl()` SSRF guard, exact/dot-bounded host allowlist, path prefix locks (`www.google.com` → `/maps/embed`), and same-origin blocking.
  - `validateAndSanitizeEmbedHtml()` — 32 KB cap, rejects `<script>`, `<iframe>`, `<object>`, `<embed>`, `<applet>`, `<base>`, `<meta>`, `<link>`, `<form>`, inline `on*=` handlers, `javascript:`/`vbscript:`/`data:text/html` URLs, `srcdoc=`, `target="_top|_parent"`, CSS `expression()`, and `@import`.
  - `buildSanitizedSrcDoc()` — wraps validated markup inside a pure-black `#000000` shell with strict `SRCDOC_CSP`.
  - `resolveSandboxAttribute()` — enforces `sandbox=""` for `mode: "html"` and refuses `allow-same-origin` on same-origin URLs.
  - `parseEmbedMessage()` — strict `postMessage` envelope validator (`channel`, `version`, `embedId`, `origin`, `source`, height clamp `120–2400px`).
- **Reusable component:** [`wix-app/src/components/embeds/SafeEmbed.tsx`](../wix-app/src/components/embeds/SafeEmbed.tsx)
  - States: loading spinner (`role="status"`), smooth fade-in on load, blocked-content alert (`role="alert"`, never mounts an iframe), and timeout fallback (`12s` default) with safe `Open in new tab ↗` (`rel="noopener noreferrer"`).
  - Usage example:
    ```tsx
    <SafeEmbed
      id="pricing-faq-note"
      title="Approved Static Notice"
      mode="html"
      html="<div><h3>Notice</h3><p>Static content only.</p></div>"
      initialHeight={200}
    />
    ```
    ```tsx
    <SafeEmbed
      id="product-demo-video"
      title="Brandzy Walkthrough"
      mode="url"
      src="https://www.youtube-nocookie.com/embed/VIDEO_ID"
      aspectRatio="16/9"
    />
    ```
- **Live verification page:** `/embeds` ([`wix-app/src/pages/embeds.astro`](../wix-app/src/pages/embeds.astro) + [`BrandzyEmbedDemo.tsx`](../wix-app/src/components/embeds/BrandzyEmbedDemo.tsx)), linked from the footer under **Resources → Embeds & Sandbox**.
- **Automated security tests:** [`wix-app/tests/embeds.test.ts`](../wix-app/tests/embeds.test.ts) — covers allowed URLs, scheme/SSRF/spoofed-host/same-origin rejection, forbidden HTML tags/attributes/size limits, sandbox escalation refusal, CSP `srcDoc`, and `postMessage` validation.

---

## 5. Secure Recommendations Going Forward

1. **Page-specific widgets & HTML blocks:** Always use `<SafeEmbed />`. Never inject page-specific untrusted HTML into Wix Custom Embeds.
2. **Site-wide analytics/tracking scripts:** Use Wix Custom Embeds (`embeds/v1/custom-embeds`) with the proper consent category (`ANALYTICS`, `ADVERTISING`, `FUNCTIONAL`), or migrate to Marketing Tags API once upgraded from Free to Premium.
3. **Never embed Brandzy authenticated pages inside iframes** and never send Wix member tokens, API keys, or secrets via `postMessage` or query parameters.
4. **If custom interactive HTML with JS is ever required**, host the snippet on a dedicated separate sandbox domain (not Brandzy's origin) and embed it via `<SafeEmbed mode="url" />` after adding that domain explicitly to `allowedHosts`.
