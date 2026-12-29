# Brandzy Homepage Interaction & Ambient Hover Glow Audit

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (`main` untouched at `60e72ab`)  
**PR #1 (open, unmerged):** https://github.com/GraySilverstein/brandzy/pull/1  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Deployment ID:** `2412dc71-a602-4e57-b5ef-afe39c52cefd`  
**Code Store Revision:** `c9a33e6f381cf423a2dca0ca35fe485c34a19328`

---

## 1. Ambient Hover Glow System Summary

Implemented purely in CSS via reusable neutral utilities in `wix-app/src/styles/effects.css` and `wix-app/src/styles/global.css` (zero JS animation libraries, zero neon/purple/pink colors, zero idle pulsing shadows):

- **Palette:** Soft white (`rgba(255,255,255,0.08)`), warm ivory (`rgba(245,242,236,0.10)`), muted stone (`rgba(222,217,208,0.07)`).
- **Shared classes:** `.bz-glow-card` (`6` on `/`), `.bz-glow-panel` (`4` on `/`), `.bz-glow-icon` (`6` on `/`), `.bz-glow-subtle` (`21` on `/`).
- **Touch safety:** Every hover glow rule is scoped inside `@media (hover: hover) and (pointer: fine)` to prevent sticky hover effects on touch devices.
- **Accessibility:** Matching `:focus-visible` ring + diffused edge illumination; reduced-motion overrides disable transitions gracefully.
- **Layout stability:** Live browser QA confirmed **zero width/height shifts** during hover on nav links, primary CTA, capability cards, and `HeroProductPreview`.

---

## 2. Complete Interactive Element Inventory

**Dead-link / empty-handler scan:** `rg -n 'href="#"|onClick=\{\(\) => \{\s*\}\}|<div[^>]*onClick' wix-app/src/` → **0 matches**. Every navigation item uses `<a href="...">`; every action uses `<button type="button|submit">`.

### Navigation, Mobile Drawer & Header (`SiteLayout.astro`, `MemberMenu.tsx`)

| Element | Expected Action | Actual Implementation | Destination / Endpoint | Verification |
| --- | --- | --- | --- | --- |
| Skip to content | Jump to main landmark | `<a href="#main-content">` | `#main-content` | PASS (DOM) |
| Brandzy logo / wordmark (header, drawer, footer) | Navigate to homepage | `<a href="/">` | `/` | PASS (`200 OK`) |
| `Platform` | Scroll to hero/platform | `<a href="/#platform">` + scroll-spy + `revealHashTarget` | `/#platform` | PASS (live) |
| `Capabilities` | Scroll to capabilities section | `<a href="/#capabilities">` + `scroll-margin-top: 100px` | `/#capabilities` | PASS (live, heading visible, clear of header) |
| `How It Works` | Scroll to process section | `<a href="/#how-it-works">` + `scroll-margin-top: 100px` | `/#how-it-works` | PASS (live, heading visible, clear of header) |
| `Case Studies` | Scroll to product walkthroughs | `<a href="/#proof">` + `scroll-margin-top: 100px` | `/#proof` | PASS (live, heading visible, clear of header) |
| `Resources` | Open live platform catalog | `<a href="/features">` | `/features` | PASS (live + Back) |
| `Pricing` | Open live Wix Pricing Plans | `<a href="/plans">` | `/plans` | PASS (live + Back) |
| `Sign in` (`MemberMenu compact`) | Open Wix Members auth | `<a href="/login">` (or account pill + `Log out` button when signed in) | `/login` / `/account` / `logout()` | PASS (live + Back) |
| `Start Business Discovery` (header CTA) | Open Discovery workflow | `<a href="/discovery">` | `/discovery` | PASS (live + Back) |
| Mobile hamburger toggle | Open solid `#000000` drawer | `<button id="bz-mobile-toggle" aria-expanded>` hides `#bz-header` | In-page drawer | PASS (live `390×844`) |
| Mobile drawer close (`×` / `Escape`) | Close drawer & restore header | `<button id="bz-mobile-close">` + `keydown` Escape | Closes drawer | PASS (live `390×844`) |
| Mobile drawer links (incl. `Workspace`) | Navigate & auto-close drawer | `<a>` click listener calls `setDrawer(false)` | `/#...`, `/features`, `/plans`, `/workspace`, `/discovery`, `/login` | PASS (live `390×844` `Capabilities`) |

### Hero & Interactive Product Preview (`index.astro`, `HeroProductPreview.tsx`)

| Element | Expected Action | Actual Implementation | Destination / Endpoint | Verification |
| --- | --- | --- | --- | --- |
| Hero `Start Business Discovery` | Open Discovery tool | `<a href="/discovery">` | `/discovery` | PASS (live) |
| Hero `Explore the Platform` | Scroll to capabilities | `<a href="#capabilities">` | `/#capabilities` | PASS (live) |
| Preview tabs (`Intelligence`, `Strategy`, `Creative`, `Campaigns`, `Analytics`) | Switch active panel + arrow keys | `<button role="tab" aria-selected>` with `ArrowLeft`/`ArrowRight` | Client state (labeled `Illustrative Preview`) | PASS (live click + `ArrowRight` → `Strategy`) |
| `Open live workspace →` | Open gated workspace | `<a href="/workspace">` | `/workspace` | PASS (`200 OK`) |

### Problem/Approach, Core Capabilities & Walkthroughs (`index.astro`, `ProductWalkthroughs.tsx`)

| Element | Expected Action | Actual Implementation | Destination / Endpoint | Verification |
| --- | --- | --- | --- | --- |
| `Start with Discovery →` | Open Discovery tool | `<a href="/discovery">` | `/discovery` | PASS (`200 OK`) |
| `View full catalog →` | Open all 8 CMS modules | `<a href="/features">` | `/features` | PASS (`200 OK`) |
| Capability `01 Business Discovery` | Open feature detail page | `<a href="/features/business-discovery">` | `/features/business-discovery` | PASS (`200 OK`) |
| Capability `02 Business Intelligence` | Open feature detail page | `<a href="/features/business-brain">` | `/features/business-brain` | PASS (`200 OK`) |
| Capability `03 Marketing Strategy` | Open feature detail page | `<a href="/features/growth-briefs">` | `/features/growth-briefs` | PASS (`200 OK`) |
| Capability `04 Creative Studio` | Open feature detail page | `<a href="/features/campaign-studio">` | `/features/campaign-studio` | PASS (`200 OK`) |
| Capability `05 Campaign Management` | Open feature detail page | `<a href="/features/governance-compliance">` | `/features/governance-compliance` | PASS (`200 OK`) |
| Capability `06 Performance Intelligence` | Open gated Workspace | `<a href="/workspace">` | `/workspace` | PASS (`200 OK`) |
| Walkthrough tabs (`DEMO 01`, `02`, `03`) | Switch demonstration + arrow keys | `<button role="tab" aria-selected>` with `ArrowLeft`/`ArrowRight` | Client state (labeled `Illustrative Demonstration Data`) | PASS (live) |
| Walkthrough CTAs (`Run Business Discovery`, `Explore Growth Briefs`, `Inspect Campaign Studio`) | Navigate to matching real page | `<a href="/discovery" | "/features/growth-briefs" | "/features/campaign-studio">` | Real routes | PASS (`200 OK`) |

### Final Conversion Section & Lead Form (`index.astro`, `HomepageLeadForm.tsx`)

| Element | Expected Action | Actual Implementation | Destination / Endpoint | Verification |
| --- | --- | --- | --- | --- |
| Closing `Start Business Discovery` | Open Discovery tool | `<a href="/discovery">` | `/discovery` | PASS (`200 OK`) |
| Closing `Explore Pricing` | Open Wix Pricing Plans | `<a href="/plans">` | `/plans` | PASS (`200 OK`) |
| Lead Form (`Name *`, `Email *`, `Website URL`, `Send Details`) | Validate → prevent double submit → persist to Wix Data → show confirmation only on server `{ success: true }` | `validateLeadInput()` + `inFlightRef` lock + `disabled={busy}` + `fetch("/api/leads", { method: "POST" })` | `POST /api/leads` (`BrandzyLeads`) | PASS (unit + live client `role="alert"` + live server `HTTP 400` Zod check; no junk row inserted) |
| Privacy follow-up `Contact` link | Open Contact page | `<a href="/contact">` | `/contact` | PASS (`200 OK`) |
| Post-submit `Submit another` button | Reset confirmation view | `<button type="button" onClick={() => setDone(null)}>` | Client state | PASS (code verified) |

### Footer (`SiteLayout.astro`)

All 12 footer links verified against real live routes returning HTTP `200`: `/`, `/discovery`, `/#platform`, `/#capabilities`, `/plans`, `/workspace`, `/features`, `/#how-it-works`, `/#proof`, `/contact`, `/login`, `/account`, `/api/health`. **Newsletter omitted** because no live email subscription provider (`BREVO_API_KEY`) is configured yet. **Legal links, office address, and social links omitted** until approved Brandzy assets are supplied.

---

## 3. Known Minor Visual Observation

- When scrolling back up to an upper anchor (`/#proof`), `#bz-header.bz-header--scrolled` keeps the top-left `Brandzy` wordmark directly over page content with no full-width scrim behind the wordmark itself (only the right-side `.bz-nav-pill` carries a `blur(24px)` smoked-glass fill). Functional navigation is unaffected; adding a subtle pill or top gradient behind the wordmark can be done in a future polish pass if desired.

---

## 4. Test & Build Results

- `npx tsc --noEmit` → **PASS (0 errors)**
- `npm test` (Vitest) → **6 test files / 53 tests passed (0 failed)** (`homepage`: 6 incl. `validateLeadInput`, glow/touch-safe rules, zero `href="#"`, arrow-key tabs, pure `#000000`)
- `rg -i talos` → **0 matches** · `PURE_BLACK` scan → **0 matches** · `node scripts/scan-secrets.mjs` → **PASS**
- `npx astro build` → **PASS** (`8.72s`)
- Live `POST /api/leads` negative validation → **`HTTP 400`** with Zod field errors
- Live browser QA (`2412dc71-a602-4e57-b5ef-afe39c52cefd`) → **PASS** (hover glow, zero layout shift, anchor scroll offsets & reveals, route + Back navigation, `ArrowRight` keyboard tab switching, empty lead-form `role="alert"`, mobile drawer `390×844`, pure `#000000`, `data-flux-webgl="active"`, `data-flux-motion="running"`, zero uncaught JS errors)
