# Brandzy Visual Identity Migration Report

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (`main` untouched at `60e72ab`)  
**PR #1 (open, unmerged):** https://github.com/GraySilverstein/brandzy/pull/1  
**Target Wix Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**Companion App ID:** `68624a4d-c464-40b4-a2de-ee0b67d2594f`  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Deployment ID (Initial Visual Release):** `81bd3361-d9be-4abc-b146-fa07c9564a2a` (Code Store rev `dc1f5f54f568daeb24feb13b2f9abcdd5864a4d9`)  
**Deployment ID (Polish Release):** `e170319d-f51a-4cce-9dca-fe4c327a1f95` (Code Store rev `8b32337876e164488ed71915cbef7dc01cf103f6`)  
**Talos Site (`7a09bc27-1cdd-466a-9023-85fdce243d3c`):** Read-only check confirmed Draft (`Wix Harmony`); **untouched**.

---

## 1. Authoritative Reference Values Extracted

Documented in full in [TALOS_VISUAL_REFERENCE.md](TALOS_VISUAL_REFERENCE.md) (extracted directly from the repository's original `src/index.css`, `src/App.css`, `src/components/TalosBackdrop.tsx`, `src/components/AmbientLightField.tsx`, `src/components/TalosNav.tsx`, `src/components/TalosHero.tsx`, `src/components/TalosPricing.css`, and `index.html`):

- **Ground & Neutrals:** `#050407` seamless obsidian black, `#0b0b0b` deep surface, `#11100e` charcoal, `#0e0e0e` matte dark card, `#1a1a1a` elevated media wrapper, `#0d0c10` dynamic pricing surface.
- **Warm Stone Focal Surface:** `#d5d0c8` (hover `#dfdad2`) with `#26241f` / `#050407` ink and `#4a4741` muted ink — used for primary pill CTAs, active tabs/toggles, and alternating contrast pricing cards (never harsh `#fff` buttons).
- **Accents & Hairlines:** `#ffffff` headings/wordmark/Flux Lines, `#ede5d8` warm ivory, restrained `#987654` bronze glow (`rgba(152,118,84,0.06)`), `#1f832e` validated semantic green, `rgba(237,229,216,0.14)` / `rgba(255,255,255,0.12)` hairlines.
- **Typography:** **`Inter`** (`700`, `-0.032em` hero `h1`: `clamp(2.6rem, 5.2vw, 54px)`) for headings/nav/buttons, **`DM Sans`** (`300` hero copy, `400` body) for crisp editorial prose, and **`Libre Bodoni`** reserved selectively for editorial/pricing callouts.
- **Flux Lines Preset (`landing` / `workspace`):** Neutral white → warm ivory `['#ffffff', '#f5f2ec', '#ded9d0']`, downward flow, fine cores (`1.8` / `1.5`), restrained glow (`0.85` / `0.6`), speed `0.4` / `0.14`, opacity `0.8` / `0.3`, click swirl enabled on landing only.

---

## 2. Files Created & Modified (`wix-app/` & `docs/`)

### Created
- `wix-app/src/styles/tokens.css` — Central design token source of truth.
- `wix-app/src/styles/effects.css` — Celestial `bz-ambient` slow GPU drift, pure-black feathered hero scrims, reveal choreography, glass focus ring, backdrop-filter fallback, reduced-motion overrides.
- `wix-app/src/components/effects/flux-lines-config.ts` — Pure TS helpers (`resolveFluxDpr`, `clampFlux`, `FLUX_MAX_COLORS`) and shared `FLUX_PRESETS`.
- `wix-app/src/components/effects/FluxLines.tsx` — Complete supplied WebGL2 procedural noise contour renderer ported intact with SSR guard, mobile DPR cap (`<= 1.5` below `768px`), reduced-motion media listener, `data-flux-webgl="active|fallback"`, intersection/visibility pausing, ResizeObserver, pointer magnet + click swirl, and WebGL resource cleanup.
- `wix-app/src/components/effects/FluxLines.css` — Full-bleed non-blocking (`pointer-events: none`) responsive container/canvas layout.
- `wix-app/src/components/effects/BrandzyBackdrop.tsx` — Single shared fixed WebGL2 renderer switching between `landing` and `workspace` presets.
- `wix-app/tests/flux-lines.test.ts` — 5 Vitest unit tests covering DPR capping, bounds clamping, neutral preset hierarchy, `tokens.css` values, and CSS/fallback/reduced-motion guards.
- `docs/TALOS_VISUAL_REFERENCE.md` — Extracted authoritative visual specification.
- `docs/BRANDZY_VISUAL_MIGRATION_REPORT.md` — This report.

### Modified
- `wix-app/src/styles/global.css` — Rebuilt on top of `tokens.css` + `effects.css`, Tailwind v4 `@theme` mapping, `Inter` + `DM Sans` + `Libre Bodoni` font imports, floating pill nav & solid mobile drawer, warm-stone CTA pills with sliding arrow, dark/light card system, `.bz-tab-strip` workspace pill tabs.
- `wix-app/src/layouts/SiteLayout.astro` — Layered `bz-ambient` + client-only `BrandzyBackdrop` (`client:only="react"`), scroll-aware floating pill header (hide down >= 20px, reveal up >= 14px), opaque full-screen mobile drawer hiding underlying header toggle, scroll reveal observer, refined editorial footer with clearance for the Wix free-plan badge.
- `wix-app/src/pages/index.astro` — Airy `92vh` 2-column editorial hero directly over live Flux Lines (no boxed card inside hero), three clean operating pillars below the fold, matte `#0e0e0e` CMS capability cards, alternating warm-stone `#d5d0c8` / matte dark Wix Pricing Plans V3 preview, full-width divider & monumental closing CTA.
- Public & Member Pages: `features.astro`, `features/[slug].astro`, `discovery.astro`, `plans.astro`, `plans/[slug].astro`, `contact.astro`, `login.astro`, `account.astro`, `workspace.astro` (`backdropMode="workspace"`).
- React Components: `MemberMenu.tsx`, `LoginForm.tsx`, `AccountView.tsx`, `PlansView.tsx`, `PlanDetailView.tsx`, `RegionalPricingSwitch.tsx`, `DiscoveryTool.tsx` (also renders live `extractedSignals` chips), `ContactForm.tsx`, `BrandzyProfilePanel.tsx`, `WorkspaceApp.tsx` (upgraded to `.bz-tab-strip` pill bar + monochrome obsidian palette).

---

## 3. Functionality Preserved

- Zero changes to backend APIs, database schema (23 Wix Data collections), SSRF validation, RBAC (`resolveTenantContext`), owner approval gates, HMAC webhook verification, AI orchestrator, Sarvam STT, Shopify OAuth, Razorpay billing, Meta publishing guard, or Wix Pricing Plans / Members SDK wiring.
- Zero `Talos` branding anywhere in `wix-app/src`, `wix-app/tests`, or `wix-app/astro.config.mjs`.

---

## 4. Build, Test & Security Results

- `npx tsc --noEmit` → **PASS (0 errors)**
- `npm test` (Vitest) → **5 test files / 47 tests passed (0 failed)** (`flux-lines`: 5, `phase3-modules`: 20, `jobs-ai-security`: 9, `webhooks`: 7, `authz`: 6)
- `rg -i talos wix-app/src wix-app/tests wix-app/astro.config.mjs` → **PASS (0 matches)**
- `node scripts/scan-secrets.mjs` → **PASS — no committed key material matched**
- `npx astro build` → **PASS** (`Server built in 9.74s` on polish build)
- Live HTTP smoke check (all 10 routes `/`, `/features`, `/features/business-discovery`, `/discovery`, `/plans`, `/workspace`, `/contact`, `/login`, `/account`, `/api/health`) → **all HTTP `200`**

---

## 5. Browser Visual Verification Summary

Inspected live at `https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com` across `1440×900`, `768×1024`, and `390×844`:
- **WebGL2 FluxLines:** Confirmed `data-flux-webgl="active"` on `/`, `/features`, `/discovery`, `/plans`, `/contact`, `/login` with full-bleed non-blocking `<canvas class="flux-lines-canvas">` (`pointer-events: none`), resizing cleanly across `1434×900`, `762×1024`, and `384×844`.
- **Typography & Tokens:** Confirmed `body` uses `#050407` + `DM Sans`, hero `h1` uses `Inter` (`700`, `54px` at 1440px, `#fff`), primary CTA uses `#d5d0c8` fill + `#050407` ink + `9999px` pill radius, `.bz-nav-pill` uses `blur(24px)` smoked glass (`48px` height).
- **Zero Horizontal Overflow & Clean Console:** `scrollWidth <= innerWidth` on all routes and viewports; zero uncaught JS errors (only expected `403` on `/members/v1/members/my` when signed out); zero `"Talos"` occurrences anywhere.
- **Polish Fixes Caught & Redeployed (`e170319d-f51a-4cce-9dca-fe4c327a1f95`):**
  1. Made `.bz-mobile-drawer` solid `#050407` (`z-index: 1200`) and hid `#bz-header` (`visibility: hidden`) while open so underlying hero copy and hamburger lines cannot peek through.
  2. Moved closing CTA hairline divider to a full-width wrapper above the copy block.
  3. Added bottom (`pb-16`) and right (`lg:pr-44`) clearance in the footer to reduce overlap with Wix's fixed bottom-right `Built on WIX Headless` badge (shown on free plan).

---

## 6. Remaining Visual Differences / Limitations

- **Free-plan Wix Badge:** Wix injects a fixed bottom-right `Built on WIX Headless` badge on free plans; upgrading to a paid Wix plan removes it natively.
- **Workspace Authenticated Visual Check:** Unauthenticated `/workspace` shows the sign-in gate cleanly; full authenticated 13-tab visual QA awaits test member login credentials.
- **WebGL2 Software Fallback:** Devices without WebGL2 gracefully fall back to the layered CSS `bz-ambient` radial drift field (`data-flux-webgl="fallback"`).
- **Reference Draft Site:** Because the separate Talos Wix Harmony site (`7a09bc27-1cdd-466a-9023-85fdce243d3c`) is an unpublished Draft, visual parity was verified against its authoritative repository source files and the rendered Brandzy screenshot.
