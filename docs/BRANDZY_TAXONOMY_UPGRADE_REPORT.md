# Brandzy — Service Taxonomy, Typography & Brand Colour Upgrade Report

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Exact commit:** the commit that adds this report. Run `git log -1 --format=%H -- docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md`. It sits directly on top of `e5696a8`.  
**Status:** Built and verified locally. **Not deployed to production.** The live site `https://brandzy-owdhuw.freebuff.site` still runs the `e5696a8` build.

Companion documents: [`BRANDZY_SERVICE_TAXONOMY.md`](BRANDZY_SERVICE_TAXONOMY.md) (full 162-type mapping, descriptions, offerings and routes), [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md) (exhaustive reference extraction inventory, before/after comparison table, source labels and anomaly notes), [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md), [`editorial/README.md`](../editorial/README.md).

> **Update — exhaustive reference re-audit (2026-12-28, same branch):** a second pass re-extracted every reference chart and corrected the taxonomy below to **162 types**: 104 reference-sourced type entries, 58 Brandzy-authored types, plus 2 reference names (Video Marketing, Influencer Marketing) mapped as links to dedicated services 09 and 12 (106 reference-listed entries in total: 98 named sub-services + 8 platforms). All 14 labelled SEM items now sit under 11 Search Engine Marketing, with one Brandzy-authored 15th entry (Voice Search Advertising); 07 Performance Marketing is Brandzy-defined; 06 Social Media Marketing carries 13 reference sub-services, 8 reference platform types and 2 mapped links. The tables and counts in this report are updated to the 162-type model. Local results after the re-audit and the visual/typography overhaul: `npm test` 18/18, `node scripts/verify-ui.mjs` 130/130, clean build passed. Service pages now show every category expanded on load, with all 162 types visible through scrolling; see [`BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`](BRANDZY_SERVICE_HIERARCHY_DISPLAY.md). See also [`BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md) and [`BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`](BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md). Still **not deployed**.

---

## 1. Deliverable 1 — Reference service taxonomy inventory

The reference site publishes its service detail in infographic charts inside six pages. Three service pages (`blank-6`, `blank-7`, `blank-8`) are empty. The reference was used for structure and depth only. No reference branding, wording, imagery or design was copied.

| Reference page | Section | Content found | Use in Brandzy |
| --- | --- | --- | --- |
| `blank-4` | SEO | 19 service types in one chart | 01 SEO — 19 types, grouped into 5 Brandzy categories |
| `blank-5` | Analytics Services | 16 service types | 02 Analytics and Reporting — category *Analytics services* (16 types) |
| `blank-11` | Reporting Services | 20 numbered entries, 19 distinct labels; item 19 has no label | 02 Analytics and Reporting — category *Reporting services* (19 usable types; no label invented for item 19) |
| `blank-9` | Content Marketing | 15 service types | 03 Content Marketing — 15 types, 3 categories |
| `blank-10` | Social Media Marketing | 15 numbered sub-services plus the 8-platform "PLATFORMS WE HANDLE" strip | 13 map to types under 06 Social Media Marketing; *Video Marketing* maps as a link to 09; *Influencer Marketing* maps as a link to 12; all 8 platforms are reference types in the "Platforms we handle" category under 06 |
| `blank-3` | Search Engine Marketing | 15 bubbles, 14 labelled names (number 11 absent; second 09 bubble unlabelled) | All 14 labelled names map to 11; one Brandzy-authored type (*Voice Search Advertising*) fills the 15th slot and is marked `brandzy` |
| `blank-6` | Email Marketing | Empty page | No reference taxonomy — 10 is Brandzy-defined from existing copy |
| `blank-7` | Affiliate Marketing | Empty page | No reference taxonomy — 08 is Brandzy-defined from existing copy |
| `blank-8` | Video Marketing | Empty page | No reference taxonomy — 09 is Brandzy-defined from existing copy |
| — | Branding and Creative Design | No reference service | 04 is Brandzy-defined from existing copy |
| — | Website Design and Development | No reference service | 05 is Brandzy-defined from existing copy |
| — | Performance Marketing | No reference service | 07 is Brandzy-defined from existing Brandzy copy (9 types); it contains no SEM items |
| — | Influencer Marketing | No reference service | 12 is Brandzy-defined from existing Brandzy copy (7 types); the reference Social *Influencer Marketing* item maps here |

- **104 type entries** are reference-sourced (`source: 'reference', detailSource: 'expanded'`): services 01, 02, 03, 06 (13 sub-services + 8 platforms) and 11 (14 labelled names).
- **2 reference names** (*Influencer Marketing*, *Video Marketing*) are mapped links on 06 to dedicated services 12 and 09. Total reference-listed entries represented: **106** (98 named sub-services + 8 platforms).
- **58 types** are Brandzy-authored (`source: 'brandzy'`): services 04, 05, 07, 08, 09, 10, 12 and the 15th SEM entry.
- Each type has one stable ID, one name, one parent service, one category and one route. All 162 IDs, names and routes are unique (checked by `npm test`, which also compares the extracted inventory entry by entry).
- Full inventory with source labels, before/after comparison table and anomalies: [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md). Full taxonomy with every type description, offering list and route: [`BRANDZY_SERVICE_TAXONOMY.md`](BRANDZY_SERVICE_TAXONOMY.md).

---

## 2. Deliverable 2 — Mapping of the 12 Brandzy services

Canonical order 01–12 is unchanged. Availability is unchanged and every type inherits the status of its parent service.

| No. | Primary service | Status | Accent | Categories (types) | Total types |
| --- | --- | --- | --- | --- | ---: |
| 01 | SEO | Available | blue | Strategy and foundations (3); Content and media search (4); Local, commerce and enterprise (4); Authority and reach (4); AI search and recovery (4) | 19 |
| 02 | Analytics and Reporting | Available | green | Analytics services (16); Reporting services (19) | 35 |
| 03 | Content Marketing | Available | cyan | Written content (5); Visual and social content (5); Campaign and interactive content (5) | 15 |
| 04 | Branding and Creative Design | Available | orange | Strategy and identity (4); Creative system (3); Campaign creative (3) | 10 |
| 05 | Website Design and Development | Available | blue-green | Plan and design (4); Build and content (3); Quality and handover (2) | 9 |
| 06 | Social Media Marketing | Ready · Key Pending | yellow | Strategy and content (4); Growth and campaigns (4); Insight and reputation (2); Specialist social (3); Platforms we handle (8) — plus 2 mapped links to services 09 and 12 | 21 |
| 07 | Performance Marketing | Ready · Key Pending | red | Paid media planning (3); Measurement and testing (4); Optimisation (2) — all Brandzy-authored | 9 |
| 08 | Affiliate Marketing | Planned | green | Programme setup (2); Partner growth (2); Tracking and review (2) | 6 |
| 09 | Video Marketing | Planned | orange | Plan and script (2); Production (3); Distribution and reuse (3) | 8 |
| 10 | Email Marketing | Planned | cyan | Strategy and flows (3); Campaigns and list (3); Delivery and review (2) | 8 |
| 11 | Search Engine Marketing | Planned | blue | Search campaigns (5); Display and retargeting (4); Local, mobile and voice (5); Commerce search (1) — 14 reference + 1 Brandzy | 15 |
| 12 | Influencer Marketing | Planned | yellow | Creator selection (2); Briefs and rights (3); Delivery and review (2) | 7 |

**Total: 162 service types in 12 services** (104 reference-sourced, 58 Brandzy-authored; 2 mapped reference links). Each type page shows the inherited status, e.g. “Ready · Key Pending (inherited)” or “Available (inherited)”, the source label (“Reference sub-service” or “Brandzy addition”), and a note that states whether the type is delivered, scoped while access is pending, or planned only. No planned service or type is presented as for sale.

---

## 3. Deliverable 3 — Pages and components modified

### New files

| File | Purpose |
| --- | --- |
| `editorial/shared/taxonomy-builders.mjs` | Small helpers that build and freeze category/type records. |
| `editorial/shared/reference-inventory.mjs` | Extracted reference baseline (re-audit): exact names, chart numbers, platform strip, anomalies, empty pages, overview card sentences. |
| `editorial/shared/taxonomy-reference.mjs` | Reference-based services: 104 reference-sourced type entries with `referencePages`; Social platform category and `referenceMappings`. |
| `editorial/shared/taxonomy-brandzy.mjs` | 58 Brandzy-authored types, including the Brandzy-defined Performance Marketing service. |
| `editorial/shared/service-taxonomy.mjs` | Validates and assembles the taxonomy per service; exports route helpers. |
| `editorial/src/pages/ServiceTypePage.tsx` | Page for `/services/:slug/:typeId`: breadcrumb, hero, inherited status, offerings, sibling types, related types, related services, preselected enquiry form, 404 for unknown types. |
| `editorial/src/styles/enhancements.css` | All new styles: taxonomy layouts, paper spreads, colour ribbon, mega-menu/drawer type panels, typography and contrast fixes. |
| `editorial/scripts/capture-screenshots.mjs` | Captures the before/after screenshot set. |
| `docs/BRANDZY_SERVICE_TAXONOMY.md` | Reference inventory, mapping, full 148-type taxonomy. |
| `docs/screenshots/taxonomy/*` | Before and after screenshots. |

### Modified files

| File | Change |
| --- | --- |
| `editorial/shared/service-registry.mjs`, `.d.mts` | One canonical model: taxonomy, `typeCount`, `categoryCount`, `getTypeRoute`, `SERVICE_TYPE_ROUTES`, red accent for 07, orange for 09. Existing IDs, numbers, names, routes and statuses unchanged. |
| `editorial/src/content/index.ts` | Helpers `getServiceTypes`, `getServiceTypeRecord`, `getRelatedTypes`, `getCategoryTypeLinks`. |
| `editorial/src/App.tsx` | New route `/services/:slug/:typeId`; existing routes unchanged. |
| `editorial/src/components/Masthead.tsx` | Mega-menu and mobile drawer use progressive disclosure: primary services first, types reveal on click/Enter/Space, one service open at a time; 01–12 order and status columns kept. |
| `editorial/src/pages/ServicesPage.tsx` | Editorial service directory on a light paper spread, colour ribbon, status filters, per-service number/status/accent/type count, expandable category and type lists linking to type pages. |
| `editorial/src/pages/ServiceDetailPage.tsx` | Existing copy kept. Adds the “Types and categories” section with availability banner, category and type accordions, offering lists, type links, and related service types. |
| `editorial/src/pages/HomePage.tsx` | Paper Editor's Note spread, prism contour lines, stronger colour accents; existing sections and index unchanged. |
| `editorial/src/components/ClosingFeature.tsx` | Strong blue feature block (`#0062F5`) with light text and ribbon. |
| `editorial/src/components/ContourLines.tsx` | `prism` option for approved-palette contour artwork. |
| `editorial/src/components/PageIntro.tsx`, `Footer.tsx` | Typography, prism contours, footer colour ribbon. |
| `editorial/src/main.tsx` | Loads `enhancements.css` after `global.css`. |
| `editorial/src/styles/global.css` | 41 `var(--text-dim)` text colours changed to `var(--text-muted)` (`#A3A3A3`). Token `--text-dim` itself is unchanged. |
| `editorial/tests/services.test.mjs` | Entry-by-entry comparison of `reference-inventory.mjs` with the implemented taxonomy, source labels, Social platforms/mappings, SEM 15 entries, Brandzy/empty/missing reference honesty, counts 162/104/58, unique routes. |
| `editorial/scripts/verify-ui.mjs` | 22 taxonomy browser checks (4 added in the re-audit, see §6). |
| `editorial/README.md`, `docs/BRANDZY_EDITORIAL_APP.md`, `docs/BRANDZY_DEPLOYMENT.md`, `docs/BRANDZY_CONTACT_AUDIT.md` | Status, routes, typography/palette notes, verification counts. |

---

## 4. Deliverable 4 — Before-and-after screenshots

All files are in `docs/screenshots/taxonomy/`. Before shots were taken from the live production site (`https://brandzy-owdhuw.freebuff.site`, commit `e5696a8`). After shots were taken from the local production build at `http://127.0.0.1:4173` with `scripts/capture-screenshots.mjs`.

| View | Before | After |
| --- | --- | --- |
| Home, 1440 | `before-home-1440.jpg` | `after-home-1440.jpg`, `after-home-768.jpg`, `after-home-1024.jpg`, `after-home-1920.jpg` |
| Home, 390 | `before-home-390.jpg` | `after-home-390.jpg` |
| Services overview, 1440 | `before-services-1440.jpg`, `before-services-1440-full.jpg` | `after-services-1440.jpg`, `after-services-1440-full.jpg`, `after-services-expanded-1440.jpg` |
| Services overview, 390 | `before-services-390.jpg` | `after-services-390.jpg` (also 768 and 1024) |
| SEO service page | `before-seo-1440.jpg`, `before-seo-390.jpg` | `after-seo-1440.jpg`, `after-seo-390.jpg`, `after-seo-types-1440.jpg` |
| Type page (new) | — | `after-type-1440.jpg`, `after-type-390.jpg` |
| Mega-menu with types open (new) | — | `after-megamenu-1440.jpg` |
| Mobile drawer with types open (new) | — | `after-drawer-390.jpg` |
| Expanded hierarchy after re-audit | — | `after-hierarchy-sem-display-1440.jpg`, `after-hierarchy-sem-voice-1440.jpg`, `after-hierarchy-social-platforms-1440.jpg`, `after-hierarchy-social-mappings-1440.jpg`, `after-hierarchy-voice-type-1440.jpg`, `after-hierarchy-voice-type-390.jpg` |
| Contact, 1440 | `before-contact-1440.jpg` | `after-contact-1440.jpg` |

Visual review of the after screenshots found and fixed one layout defect: the desktop mega-menu type links were inheriting a narrow three-column link grid from `global.css`. The type chips now use the full menu column width. The after screenshots show readable chips in one row per category.

---

## 5. Deliverable 5 — Typography and colour audit

### Colour

Only the approved 14 colours are used. The built CSS check confirms this (a verify-ui check scans every colour in the built CSS).

| Colour | Hex | Where it now appears |
| --- | --- | --- |
| Blue | `#0062F5` | Dominant: primary buttons, links, cover glow, The Next Edition, Behind the Work quote block, ribbon, focus rings, nav underline |
| Cyan | `#009BF9` | Small numerals on dark surfaces, gradients with blue, contour lines, paper-spread accents, hover states |
| Green | `#2AB625` | Services 02 and 08 accents, “Available” status, footer ribbon, contour lines |
| Yellow | `#FDC503` | Services 06 and 12 accents, “Ready · Key Pending” status, ribbon, contour lines |
| Orange | `#FD7303` | Services 04 and 09 accents, ribbon, contour lines |
| Red | `#F92514` | Service 07 accent (new `[data-accent='red']`), ribbon, form errors, contour lines |

- The Services page and several dark sections use a six-colour ribbon in approved order: blue, cyan, green, yellow, orange, red.
- New light paper spreads (`.section--paper`, `#F5F5F5` with `#050505` text) alternate with dark spreads and the strong blue feature blocks.
- Validation of blue dominance in the built CSS: token uses are blue 156, cyan 47, orange 7, yellow 6, green 5, red 5. Blue is used most.
- Service accent map: 01 blue, 02 green, 03 cyan, 04 orange, 05 digital/blue-green, 06 yellow, 07 red, 08 green, 09 orange, 10 cyan, 11 blue, 12 yellow.

### Typography

Manrope only, self-hosted. `enhancements.css` raises small text systematically:

| Element | Before | After |
| --- | --- | --- |
| Secondary text colour | `--text-dim` `#737373` (41 places) | `--text-muted` `#A3A3A3` |
| Body text | 16px | 16px desktop, 16px mobile (audited) |
| Small blue numerals on dark | Blue 9.5–12px, contrast 3.95:1 | Cyan, contrast above 4.5:1 |
| Service card summary | 13–14px | 16px |
| Service card category summary | 12–13px | 14px |
| Type description, offering description | 13–14px | 16px |
| Type context links, legend items, small buttons | 12–13px | 14px |
| Status pills | 11.5px | 12.5px |
| Footer headings, bottom row, colophon | 11–12px | 13–14px |
| Filter buttons | 12–13px | 14px |
| Mobile cover buttons | 13px | 14px |
| White labels over artwork | White on light paper (1.00:1) | Dark chip background, readable |

The readability check audits 8 routes at 1440px and 390px: no visible text under 12px, body text at least 16px, paragraph text at least 14px, text contrast at least 4.5:1 (3:1 for large text), and minimum sizes for nav, buttons, links, captions, labels and metadata.

Remaining small text below 14px is metadata, folios, status pills and captions at 12–13px, which matches the requested targets.

---

## 6. Deliverable 6 — Test results actually observed

| Check | Command | Result |
| --- | --- | --- |
| Clean production build | `VITE_WIX_PARENT_ORIGINS="http://127.0.0.1:4180" npm run build` (`tsc --noEmit` + Vite build) | **Passed**. Vite warning only: main chunk 500.62 kB, above the 500 kB warning limit. |
| Node tests | `npm test` | **18/18 passed** |
| Local browser suite | `node scripts/verify-ui.mjs` (Edge, `playwright-core`, `http://127.0.0.1:4173`) | **130/130 passed** after the subsequent interaction and typography polish pass |

The browser suite uses the local production build served by `server/index.mjs` with `FRAME_ANCESTORS="'self' http://127.0.0.1:4180 https://*.wixsite.com"`. The build for the iframe checks uses `VITE_WIX_PARENT_ORIGINS="http://127.0.0.1:4180"`.

What the 130 checks cover (the previous 99 are preserved; 18 taxonomy checks from the first pass, 4 from the re-audit, 5 from the visual/typography overhaul, 1 expanded-hierarchy check and 3 interaction/typography polish checks):

- **Existing baseline:** server headers/CSP, SPA fallback, 404s, API validation, palette-only CSS, 12 routes at 390, 768, 1024, 1440 and 1920 widths (no overflow, fonts, images, logo, reveals, no errors), canonical 12-service order everywhere, filters, contact details in footer/Contact/closing/mobile drawer, contact validation, valid submit, duplicate, disclosure, iframe harness, motion states, reduced motion, touch, keyboard, skip link.
- **New taxonomy checks:**
  - Mega-menu discloses the 19 SEO types progressively, keeps one service open, and shows all 35 Analytics and Reporting types when switched; type accordion toggles with Enter and Space.
  - All 12 service overview cards expand and collapse; the overview exposes all 162 canonical type links with no duplicates.
  - Mobile drawer accordion reveals and collapses 19 SEO types.
  - All 12 service pages show canonical categories and types, inherited availability, valid in-page anchors, and working category and type accordions; category and type accordions work with Enter and Space.
  - All 162 type routes return HTTP 200 on direct load.
  - One type page per service (first type) shows the correct H1, all offerings, sibling links, 4 related type cards, related services, breadcrumb, inherited status, preselected service in the enquiry form, the enquiry form and the CTA, with no overflow.
  - Unknown type route shows the 404 page.
  - A type page has no horizontal overflow at 390px.
  - Re-audit additions: mega-menu reveals all 15 SEM entries and all 21 Social entries (including 8 platforms), one service at a time; Search Engine Marketing page shows all 15 chart entries; Social Media Marketing page lists all 15 reference names (13 types + 2 mapped dedicated-service links) and all 8 platforms; Voice Search Advertising is marked as a Brandzy addition and inherits Planned status. Type-page checks also verify the category breadcrumb and source label.
- **New readability audit:** 8 routes at 1440px and 390px — minimum sizes, contrast, paragraph sizes, body size (see §5).
- **New colour checks:** six-colour ribbon in approved order, light paper spread colours, 12 cards cover all six accents, homepage alternates dark, paper, blue and colour-blocked spreads, blue is the most used brand token in built CSS.

`npm test` (17 tests) covers contact validation and storage, duplicates, rate limits, Brevo paths, central contact config, conflicting contact scan, canonical registry order and statuses, detail-record mapping, and four taxonomy tests: completeness with useful descriptions and offerings; entry-by-entry reference inventory comparison with honest source labels; Brandzy-only and empty/missing reference services recorded honestly (Social 21 types + 2 mappings, SEM 15 with 14 reference + 1 Brandzy, Performance Marketing all Brandzy, counts 162/104/58); unique type routes with inherited availability.

---

## 7. Deliverable 7 — Known limitations

- **Not deployed.** Production still runs commit `e5696a8`. No deployment tool was available in this session, and deployment was held until verification passed.
- **No production checks after this change.** The 56-check live suite and the production iframe harness were not re-run because no deployment was made. The local iframe harness passed in the 117-check local suite.
- **No live Wix editor embed.** Same limitation as before. The Wix site was not touched.
- **Brevo email delivery is not configured.** Enquiries are stored and the form states this. Unchanged.
- **Reference gaps.** The reference Email, Affiliate and Video pages are empty; Reporting item 19 has no label and no entry is invented for it; SEO has no printed numbers 6, 14 and 15 (three unnumbered labelled cards); SEM has 15 bubbles but 14 labelled names (number 11 absent, second 09 bubble unlabelled) — the 15th type is a Brandzy addition marked `source: 'brandzy'`; there is no reference Branding, Website Design, Performance Marketing or Influencer list. Those types are Brandzy-authored and marked `source: 'brandzy'`. They are not claimed as reference-derived.
- **Screenshots are of the local build.** After screenshots come from `http://127.0.0.1:4173`, not from production.
- **Browser coverage.** Checks ran in headless Microsoft Edge through `playwright-core` at five widths. Other browsers and real touch hardware were not tested.
- **Build warning.** The main JS chunk is 500.62 kB (warning limit 500 kB). The build passes; no behaviour impact.
- **Accent label for 05.** Service 05 keeps its existing `digital` accent token (blue with restrained cyan). It uses only approved colours.

---

## 8. Deliverable 8 — Git commit and branch

- **Branch:** `wix-headless`
- **Base commit:** `e5696a8` (`feat(editorial): deploy Brandzy Studio Journal to Freebuff Sites`)
- **Exact commit:** run `git log -1 --format=%H -- docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md` on `wix-headless`.
- `main` and PR #1 were not changed.
- Not deployed to production.
