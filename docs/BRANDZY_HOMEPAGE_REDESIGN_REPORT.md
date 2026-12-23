# Brandzy Complete Homepage Redesign Report

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (`main` untouched at `60e72ab`)  
**PR #1 (open, unmerged):** https://github.com/GraySilverstein/brandzy/pull/1  
**Target Wix Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Deployment ID:** `ca9a76f2-957a-45aa-856b-583818ca8a35`  
**Code Store Revision:** `fbe8837c5017c169dcf1e80b77e2f3040fba2ea5`  
**Talos Site (`7a09bc27-1cdd-466a-9023-85fdce243d3c`):** Untouched

---

## 1. Homepage Information Architecture (10 Sections in Order)

| # | Section | Anchor / Route | Implementation |
| --- | --- | --- | --- |
| 1 | Navigation | `#bz-header` | `SiteLayout.astro` — geometric diamond Brandzy mark + wordmark, floating smoked-glass pill nav (`Platform`, `Capabilities`, `How It Works`, `Case Studies`, `Resources`, `Pricing`), `Sign in` (`MemberMenu compact`), and `Start Business Discovery` (`#D5D0C8` pill CTA); scroll-spy active highlighting & solid `#000000` mobile drawer (`<= 1140px`). |
| 2 | Hero + Product Preview | `#platform` | `index.astro` + `HeroProductPreview.tsx` — editorial 2-col layout (`Inter` bold tight-tracked `h1`, `DM Sans` copy, dual pill CTAs) over pure `#000000` + live React Bits WebGL2 Flux Lines, paired with 5-tab interactive workspace architecture preview. |
| 3 | Trust & Integration Strip | `#platform` (below hero) | Honest monochrome strip distinguishing **Live** (`Wix`), **Ready · Key Pending** (`Shopify`, `Gemini`, `OpenRouter`, `Meta`, `Razorpay`, `Sarvam AI`), and **Planned** (`Brevo`). Zero fake partner badges or fictional client logos. |
| 4 | Problem & Brandzy Approach | — | 4 genuine disconnects + `"One connected intelligence layer."` 6-stage pipeline (`Business Context → Intelligence → Strategy → Creative → Execution → Measurement`). |
| 5 | Core Capabilities | `#capabilities` | 6-card grid with monochrome line SVGs, honest statuses, and real route links (`Business Discovery`, `Business Intelligence`, `Marketing Strategy`, `Creative Studio`, `Campaign Management`, `Performance Intelligence`). |
| 6 | Product Proof | `#proof` | `ProductWalkthroughs.tsx` — `"See how connected intelligence works."` 3 interactive demonstrations clearly labeled **`Illustrative Demonstration Data`** (replaces fabricated case studies). |
| 7 | How Brandzy Works | `#how-it-works` | 4-step connected roadmap (`01 Discover`, `02 Understand`, `03 Strategise`, `04 Execute & Measure`) featuring explicit **`"Nothing publishes without your approval."`** guardrail pill. |
| 8 | Credibility & Principles | `#principles` | `"Designed around better business decisions."` 4 alternating warm-stone (`#D5D0C8`) / matte dark (`#0a0a0a`) product principle cards (replaces fabricated testimonials). |
| 9 | Final Conversion & Lead Form | `#lead-capture` | Closing headline, `Start Business Discovery` + `Explore Pricing` CTAs, and `HomepageLeadForm.tsx` wired live to `POST /api/leads` (`BrandzyLeads`). |
| 10 | Footer | `contentinfo` | Verified real routes only (`Product`, `Resources`, `Account & Status`). Zero invented office addresses, emails, social accounts, or unwritten legal pages. |

---

## 2. Files Created & Modified

### Created
- `wix-app/src/components/homepage/HeroProductPreview.tsx`
- `wix-app/src/components/homepage/ProductWalkthroughs.tsx`
- `wix-app/src/components/homepage/HomepageLeadForm.tsx`
- `wix-app/tests/homepage.test.ts` (4 unit integrity tests)
- `docs/BRANDZY_HOMEPAGE_REDESIGN_REPORT.md`

### Modified
- `wix-app/src/pages/index.astro`
- `wix-app/src/layouts/SiteLayout.astro`
- `wix-app/src/components/members/MemberMenu.tsx` (added `compact` mode)
- `wix-app/src/styles/global.css` (nav pill spacing & `1140px` responsive breakpoint)

---

## 3. Real vs. Illustrative Data Transparency

- **Real / Live:** Wix Data CMS (`BrandzyPlatformFeatures`, `BrandzyLeads`, 23 total collections), Wix Members auth (`MemberMenu`), Wix Pricing Plans V3 (`/plans`), SSRF-safe Business Discovery (`/discovery`), live API health (`/api/health`), live lead submission endpoint (`POST /api/leads`), and official WebGL2 Flux Lines (`#FFFFFF`, `#F5F2EC`, `#DED9D0` over `#000000`).
- **Illustrative (Explicitly Labeled):**
  - `HeroProductPreview.tsx`: labeled **`"Illustrative Preview · Architecture View"`** — displays real collection names, API endpoints, and workflow guardrails (no fake ROAS, traffic spikes, or customer names).
  - `ProductWalkthroughs.tsx`: labeled **`"Illustrative Demonstration Data"`** — demonstrates exact SSRF/strategy/approval data transformations using `https://example-brand.com`.
- **Deliberately Omitted:** Zero fake customer case studies, zero fake testimonials, zero Partner badges (`Google Partner`, `Meta Business Partner`), zero invented office address/email/social handles, zero fake calendar widget, and zero unwritten `/privacy` or `/terms` links.

---

## 4. Integrations & CTA Destinations

| CTA / Nav Link | Destination | Verified Status |
| --- | --- | --- |
| `Platform` | `/#platform` | Anchor exists (`200`) |
| `Capabilities` / `Explore the Platform` | `/#capabilities` | Anchor exists (`200`) |
| `How It Works` | `/#how-it-works` | Anchor exists (`200`) |
| `Case Studies` | `/#proof` | Anchor exists (`200`) |
| `Resources` / `View full catalog` | `/features` | HTTP `200` |
| `Pricing` / `Explore Pricing` | `/plans` | HTTP `200` |
| `Sign in` | `/login` | HTTP `200` |
| `Start Business Discovery` | `/discovery` | HTTP `200` |
| `Open Workspace` | `/workspace` | HTTP `200` |
| `Contact` | `/contact` | HTTP `200` |
| Lead Form (`Send Details`) | `POST /api/leads` | Live Wix Data insert (`BrandzyLeads`) |

---

## 5. Build, Test, Security & Live Verification Results

- `npx tsc --noEmit` → **PASS (0 errors)**
- `npm test` (Vitest) → **6 test files / 51 tests passed (0 failed)** (`homepage`: 4, `flux-lines`: 5, `phase3-modules`: 20, `jobs-ai-security`: 9, `webhooks`: 7, `authz`: 6)
- `rg -i talos src tests astro.config.mjs` → **PASS (0 matches)**
- `rg -n "(#050407|74,\s*104,\s*182|96,\s*78,\s*168|bz-ambient)" src` → **PASS (0 matches)**
- `node scripts/scan-secrets.mjs` → **PASS**
- `npx astro build` → **PASS** (`8.00s`)
- Live HTTP smoke check (14 routes incl. 5 feature detail slugs, `/discovery`, `/plans`, `/workspace`, `/contact`, `/login`, `/account`, `/api/health`) → **all HTTP `200`**
- **Multi-Viewport Browser QA (`ca9a76f2-957a-45aa-856b-583818ca8a35`):**
  - `1920×1080`: `1914px` width, centered `1440px` container, **0 horizontal overflow**.
  - `1440×900`: single-line floating pill nav (`859.86×48px`), all 10 sections present in order, `data-flux-webgl="active"`, `data-flux-motion="running"`, `.bz-ambient` count `0`, pure `rgb(0, 0, 0)` ground, all interactive tabs (`HeroProductPreview` & `ProductWalkthroughs`) verified switching cleanly, accessible lead form verified (no dummy lead submitted to production), zero `"Talos"` text, zero uncaught JS errors (only expected logged-out `403` on `/members/v1/members/my`).
  - `768×1024`: mobile toggle visible, desktop pill hidden, **0 horizontal overflow**.
  - `390×844` & `360×800`: **0 horizontal overflow**, solid `#000000` mobile drawer opens/closes hiding `#bz-header`, clean single-column hero & preview stacking.
  - Verified `/discovery`, `/plans`, `/features`, and `/login` render updated header & pure `#000000` ground.
  - Final hero screenshot saved in conversation artifacts (`final_step_24.png`).

---

## 6. Minor Observations & Remaining Limitations

- **Free-plan Wix Badge:** Wix's fixed bottom-right `Built on WIX Headless` badge (present on Free plan only) overlaps the bottom-right corner of `HeroProductPreview` at `1440×900` scroll top and partially overlaps the secondary CTA at `360×800` until dismissed or scrolled. Upgrading to a paid Wix plan removes it natively.
- **Scroll-Reveal Anchor Jumps:** Jumping directly to a lower anchor past intermediate sections leaves intermediate `.bz-reveal` blocks waiting for intersection until scrolled through.
- **Mobile Eyebrow Contrast:** On `390px` / `360px`, bright Flux Lines arcs occasionally cross behind the muted gray hero eyebrow (`text-white/55`).
- **Missing External Assets / Legal Copy:** Official Privacy Policy/Terms pages, verified social handles, and real customer case studies/testimonials should be added only once approved content and verified outcomes are supplied by the Brandzy owner.
