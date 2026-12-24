# Brandzy Wix HTML Embed Research

**Status:** Research completed against Wix documentation and the existing repository audit. **No HTML Embed element has been created or tested on a native Wix site for Brandzy.**
**Date:** 2026-12-24

---

## 1. Question

Can Brandzy use a Wix HTML Embed experience on the new native Wix site, and can that embed be managed through Wix APIs or must it be placed manually in the editor?

---

## 2. Existing Headless site (context only)

The current Brandzy Wix site (`ac972c51-9426-4c61-a052-840eade9a4f9`) is a **Wix-managed Headless** project (Astro + React, `wix-app/wix.config.json` has an `appId`). Its earlier audit is in `docs/WIX_HTML_EMBED_SUPPORT.md`. Key findings from that audit:

- Traditional Wix Editor HTML iFrame elements (`$w('#html1')`) are **not available** on Wix Headless (`EDITORLESS`).
- Wix Custom Embeds (`embeds/v1/custom-embeds`) are site-wide only; `pageFilter` is read-only. They inject into the parent DOM with no isolation and are suitable only for audited site-wide scripts.
- Wix Marketing Tags (`marketing/v2/tags`) returned `428 NOT_A_PREMIUM_SITE` on the Free plan.
- The headless site used a custom `<SafeEmbed />` sandboxed iframe component for page-level embeds.
- Those findings apply to the **Headless** site. They are not the behaviour of a native Wix Editor/Studio site.

---

## 3. Native Wix site findings

### 3.1 Wix Studio / Editor HTML iFrame element

Source: Wix Help Center, **"Studio Editor: Adding an HTML iFrame Element"** (updated 2026-10-05), and Wix Velo **"Working with the HTML iframe Element"** (accessed 2026-12-24).

| Aspect | Verified finding |
| --- | --- |
| What it is | An element that embeds custom HTML code or an external HTTPS URL in a sandboxed `iframe` on a page. |
| JavaScript | Sandboxed iframe; Wix re-enables `allow-scripts` for custom code. |
| Other sandbox tokens re-enabled by Wix | `allow-same-origin`, `allow-forms`, `allow-popups`, `allow-pointer-lock`. |
| Blocked by the sandbox | Browser APIs generally, plugins (`<embed>`, `<object>`, `<applet>`), automatically triggered behaviour such as autoplay or autofocus. |
| HTTPS | Code must use HTTPS resources; HTTP is not displayed. |
| External sites | Sites with embedding restrictions (`X-Frame-Options` / CSP `frame-ancestors`) may not display. |
| Responsive sizing | The HTML element is an iframe; embedded content is not automatically responsive. Use percentage sizing and, for dynamic height, a validated `postMessage` height handshake from the iframe to the parent. |
| Page-code messaging | Velo page code can communicate with the HTML element via its messaging API (`onMessage` / `postMessage`); it cannot directly access the iframe DOM. |
| Editor availability | Wix Editor and Wix Studio (including responsive/Studio layouts). Wix Harmony does not support Velo site code; it supports limited custom code snippets with HTML, JavaScript and CSS. |

**Security implication:** Because Wix re-enables `allow-same-origin` together with `allow-scripts`, embedded content from an untrusted or compromised source can run scripts with same-origin privileges relative to the embedded resource and access its own origin storage/cookies. Only embed content you control or from a trusted provider, and never put Wix member tokens, API keys or secrets in embed markup.

### 3.2 Custom Code (site-wide snippets)

Source: Wix Developer Docs, **"About Custom Code"** (accessed 2026-12-24); Wix Help Center note on December 2025 frontend security measures.

- Custom Code runs in the browser only.
- It **cannot** interact with Wix page elements, data collections, backend methods, or business solutions such as Stores, Bookings or Pricing Plans.
- It only works with the raw HTML DOM and external resources.
- Wix generates dynamic class names and element IDs; selectors are not stable and can break on publish/update.
- New frontend security measures introduced in December 2025 may block snippets that previously worked until the provider updates them.

### 3.3 Can an HTML Embed be managed through Wix APIs?

- Wix's public REST APIs cover business data (CMS, Bookings, email, media, sites, etc.) but **no public API was found or verified for creating or editing elements on the Wix Editor/Studio page canvas**, including the HTML Embed element.
- Wix's Custom Embeds API (`embeds/v1/custom-embeds`) is a different feature for site-wide custom embeds, not the native HTML iframe element. It does not provide per-page placement.
- The Wix MCP server (`https://mcp.wix.com/mcp`, OAuth required, not connected in this environment) exposes documentation search, `CallWixSiteAPI`, and `ManageWixSite`; its published tool list does not state that it edits native page layouts or HTML Embed elements. This was **not tested** and is not claimed.
- A community project (`Studio-1119-Inc/wix-editor-mcp`) exists that drives the Wix editor through Playwright and internal `documentServices` APIs. It is **unofficial, relies on undocumented internal APIs and is not recommended for a live production site** without explicit owner acceptance and controlled testing.

**Conclusion:** On the native Wix site, Wix APIs cannot be claimed to manage the native HTML Embed component. Any HTML Embed element must be added and positioned **manually in the Wix Editor/Studio**, and its code updated manually or through a controlled process. This has not been verified by live testing because no Wix login exists in this environment.

---

## 4. Security and implementation requirements (if an embed is used)

1. **HTTPS only** for all sources, scripts, fonts and images.
2. **Trusted sources only**; never embed arbitrary user-submitted HTML.
3. **Sandbox attributes:** where the embed is a custom-coded iframe or controlled by the provider, use the strictest sandbox that still works. Do not add `allow-top-navigation`, `allow-same-origin` + scripts for untrusted content, or `allow-modals` without need.
4. **Content Security Policy:** apply a restrictive `frame-ancestors`/CSP where the embedded origin is controlled; note that Wix Headless hosting did not emit a default CSP, and native Wix CSP is platform-managed.
5. **`postMessage`:**
   - specify an exact target origin (never `*`);
   - on the parent, verify `event.source === iframe.contentWindow` and an exact allowlisted `event.origin`;
   - validate message `type`, version and `height` (clamp to a sensible range such as 120–2400px);
   - never send or accept secrets, member tokens or personal data in messages.
6. **Responsive sizing:** width 100%; fixed aspect ratios for media; `clamp()` for minimum/maximum height; allow scroll only if necessary and test at 390px width.
7. **Authentication boundaries:** never embed Brandzy authenticated pages, member areas or admin screens. An embedded page cannot share the host session safely.
8. **Loading and fallback:** show a labelled fallback link if the iframe fails; avoid blocking main-page rendering; lazy-load heavy embeds where supported.
9. **Privacy/consent:** third-party embeds that set cookies or track visitors need a consent decision before activation.

---

## 5. Brandzy decision

- The native Brandzy launch does **not** need HTML Embeds. Homepage, services, contact, portfolio and resources use native Wix elements, CMS and Velo.
- The enquiry form is a native Velo form posting to the site's own backend — not a third-party embedded form. This keeps validation, duplicate checks and CMS storage inside Wix.
- If a future page needs an embed (e.g., an official video player or map), add it manually as a native HTML iFrame with HTTPS-only content, strict sandboxing, validated `postMessage` sizing and a fallback link. Do not describe it as API-managed.
- For the current Headless site, keep the `<SafeEmbed />` approach documented in `docs/WIX_HTML_EMBED_SUPPORT.md` until that architecture is retired.
