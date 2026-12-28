# Brandzy — Visual Asset and Typography Overhaul

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Exact commit:** the commit that adds this report. Run `git log -1 --format=%H -- docs/BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`.  
**Status:** Built, verified locally and **deployed to production** on 2026-12-28 at commit `2b5f1c6f70f6659373c63fc290021b5a7ef22f41` (`brandzy-production-deploy-04`, operation `a073d7af-f494-4766-8f19-e5c8251b2151`; live suites 29/29 preview and production). Wix, `main` and PR #1 were not changed.

Related documents: [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`BRANDZY_SERVICE_TAXONOMY.md`](BRANDZY_SERVICE_TAXONOMY.md), [`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](BRANDZY_TAXONOMY_UPGRADE_REPORT.md), [`BRANDZY_EDITORIAL_APP.md`](BRANDZY_EDITORIAL_APP.md), [`editorial/README.md`](../editorial/README.md).

---

## 1. Summary

- The seven generic abstract JPEGs that were reused across unrelated services were removed (523 KB). They were replaced by **19 original Brandzy editorial colour plates**: one unique plate for each of the 12 services, plus cover, process, About, Contact and three Journal plates.
- Each plate is an original vector master (SVG, 7–11 KB) with **three responsive WebP derivatives** (480w, 800w and 800/1200/1248w). Total of all 57 WebP files: **974 KB**.
- Artwork was added to places that had none: Services overview cards, every Journal card, Journal articles, About and Contact. Every service and type page now shows the artwork of its own service.
- All six Brandzy colours now have clear, repeated roles: service accents, colour plates, six-colour ribbons on interior pages and footer, numbered colour blocks in process and principles lists, card borders, journal category markers, focus rings and button states. Blue remains the dominant colour.
- Site-wide typography was raised: no body or secondary text below 15 px, no caption below 14 px, metadata at 13–14 px, navigation 15 px, buttons 14–16 px, form labels 15.5 px. Manrope is kept.
- Contrast re-audit found and fixed accent-coloured small text on dark surfaces and white text on red chips. All colours pass WCAG AA where audited.
- Not fabricated photography: the image generation service hit its limit during this session, so the new imagery is **bespoke original vector artwork**, not stock or AI photography. It is presented as editorial artwork, never as client work or portfolio photography. The Our Work empty-archive plate stays honest and was recoloured into the Brandzy palette.

---

## 2. Image audit — before this pass

Every image in the running site was inspected: `public/editorial/*.jpg`, the Our Work `WorkPlate` SVG, and the official brand logo files.

| Asset before | Size | Where it was used | Purpose | Audit finding | Replacement |
| --- | --- | --- | --- | --- | --- |
| `cover.jpg` | 800×1076, 51 KB | Home cover plate | Hero artwork | Generic dark glass-ring render; almost only blue/cyan; did not express the "seen" cover idea | `art-cover` (3:4) — blue ring with prism colour arcs, paper and sphere forms |
| `search.jpg` | 1184×880, 146 KB | 01 SEO, 08 Affiliate, 11 SEM; SEO feature story; type pages under those services; taxonomy ledger plates | Service artwork | **Same image reused for three unrelated services** (SEO, Affiliate, SEM); heavy file | `art-seo`, `art-affiliate`, `art-sem` — three distinct plates |
| `process.jpg` | 1184×880, 85 KB | 02 Analytics and Reporting, 07 Performance Marketing; homepage "Behind the work"; type pages | Service artwork and studio process | **Same image for two unrelated services and the process section**; generic desk render; no colour identity | `art-analytics`, `art-performance`, `art-process` — distinct plates; process shows editorial desk, proof sheet, swatch tiles and magnifier |
| `content.jpg` | 1184×880, 60 KB | 03 Content Marketing, 09 Video Marketing, 10 Email Marketing; Content feature story; type pages | Service artwork | **Same image for three unrelated services**; dark blueprint render with weak colour range | `art-content`, `art-video`, `art-email` — distinct plates |
| `brand.jpg` | 1184×880, 33 KB | 04 Branding and Creative Design; type pages | Service artwork | Generic orange/yellow cubes; no identity-system idea | `art-branding` — arch, sphere, swatch cards and geometric marks |
| `web.jpg` | 1184×880, 72 KB | 05 Website Design and Development; type pages | Service artwork | Acceptable grid render but only blue tones; shared type-page look | `art-website` — layered glass interface panels, grid, colour blocks |
| `journal.jpg` | 1184×880, 61 KB | 06 Social Media Marketing, 12 Influencer Marketing; Home Journal lead; Resources lead card; type pages | Service artwork and Journal cover | **Same image across two services and all Journal coverage**; no category distinction | `art-social`, `art-influencer`; Journal now has `art-journal-seo`, `art-journal-brand`, `art-journal-strategy` |
| `WorkPlate` SVG | inline | Our Work empty state | Honest archive of empty frames | Good intent; only blue lines, no palette | Kept the honest empty-frame plate; recoloured frame outlines and palette bars into all six colours |
| Official Brandzy logo, favicons, app icons | `public/brand/*` | Masthead, footer, error page, social image | Brand mark | Official asset; no change requested | **Preserved unchanged** |

**Places with no meaningful imagery before:** Services overview cards (text only), non-lead Journal cards (text only), Journal articles (no image), About (no image), Contact (no image). All now have editorial artwork.

---

## 3. New artwork catalogue

All plates are generated from code as original SVG compositions in `editorial/public/editorial/`. They share one art direction: deep charcoal ground, geometric colour fields, soft studio light and grain, registration marks and a six-colour palette tick bar. They contain no text, no logos and no people. Each service plate uses its service accent as the dominant colour, supported by the other five colours.

| Artwork base | Placement | Dominant colours | Motif |
| --- | --- | --- | --- |
| `art-cover` | Home cover plate (3:4) | Blue, prism colours | Glass ring, prism arcs, folded paper plane, orange tile, cyan sphere |
| `art-seo` | 01 SEO page hero, ledger, feature card, type pages | Blue, cyan | Magnifier lens over a search grid, rising result bars, light sweep |
| `art-analytics` | 02 Analytics and Reporting | Green, cyan, blue | Sculptural bar chart, trend line, glass spheres |
| `art-content` | 03 Content Marketing | Cyan, blue, orange | Fanned editorial sheets, headline blocks, colour fields |
| `art-branding` | 04 Branding and Creative Design | Orange, yellow | Arch, sphere, geometric mark, six-colour swatch fan |
| `art-website` | 05 Website Design and Development | Blue, green | Layered glass interface panes, modular grid, colour tiles |
| `art-social` | 06 Social Media Marketing | Yellow, orange, red | Overlapping speech bubbles with dots |
| `art-performance` | 07 Performance Marketing | Red, orange | Diagonal speed beams, chevrons, rising trajectory |
| `art-affiliate` | 08 Affiliate Marketing | Green, cyan | Linked glass rings and network lines |
| `art-video` | 09 Video Marketing | Orange, red, blue | Film frames with play marks, projector beam |
| `art-email` | 10 Email Marketing | Cyan, green | Envelope with seal, paper plane, colour cards |
| `art-sem` | 11 Search Engine Marketing | Blue, red | Bid tiles, auction sheet, magnifier, shopping marks |
| `art-influencer` | 12 Influencer Marketing | Yellow, orange | Megaphone form with colour waves and sparks |
| `art-process` | Home "Behind the work" | Cyan, orange | Editorial desk: proof sheet, swatch tiles, magnifier, colour badges |
| `art-about` | About page figure | Blue, orange | Gallery wall of six colour plates, bench with samples |
| `art-contact` | Contact page figure | Cyan, blue | Letterhead, envelope, colour swatch chips, pen |
| `art-journal-seo` | Journal cards / SEO article | Blue, cyan, green | Audit checklist with ticks and magnifier |
| `art-journal-brand` | Journal cards / Branding article | Orange, yellow | Brand board with marks and swatches |
| `art-journal-strategy` | Journal cards / Strategy article | Green, cyan | Target rings, planning card, bar chart |

Files: `<name>.svg` (vector fallback, 7–11 KB), `<name>-480.webp`, `<name>-800.webp`, and `<name>-1200.webp` (cover) or `<name>-1248.webp` (all others).

Component: `editorial/src/components/EditorialArt.tsx` uses `<picture>` with a WebP `<source srcset sizes>` and the SVG fallback `<img>`. `artVariant` values in `shared/service-registry.mjs` are now unique per service (`seo`, `analytics`, `content`, `branding`, `website`, `social`, `performance`, `affiliate`, `video`, `email`, `sem`, `influencer`).

---

## 4. Palette roles (six colours)

| Colour | Hex | Meaningful roles added or strengthened |
| --- | --- | --- |
| Blue | `#0062F5` | Dominant brand colour: primary buttons, links, cover artwork, closing feature block, ribbon first segment, service accents 01/11, website and strategy plates, focus rings on light paper |
| Cyan | `#009BF9` | Secondary: artwork glows, ribbon second segment, service accents 03/10, small numerals on dark, hover/focus highlights, chips |
| Green | `#2AB625` | Service accents 02/08, success status, ribbon third segment, analytics/affiliate/strategy plates, colour chips |
| Yellow | `#FDC503` | Service accents 06/12, Ready · Key Pending status, ribbon fourth segment, social/influencer/journal-brand plates, chips |
| Orange | `#FD7303` | Service accents 04/09, About figure frame, ribbon fifth segment, branding/video/process plates, chips |
| Red | `#F92514` | Service accent 07, ribbon sixth segment, performance/SEM plates, error states, chips |

Where each colour appears: six-colour ribbons on Services, every interior PageIntro (About, Our Work, Resources, Contact and all service/type pages) and the footer; unique service accent bars on hero artwork, feature cards, service cards, journal cards, article figures and related cards; palette bars and colour areas inside all 19 plates; numbered colour blocks cycling the full palette on the process list, About principles, Our Work documentation list and About section indexes; journal category chips and card borders; status pills; buttons and focus states. Blue remains the most-used brand token in built CSS.

---

## 5. Typography changes

Manrope is kept throughout. Changes are in `editorial/src/styles/enhancements.css` (final "Visual asset & typography overhaul" block).

| Text role | Before | After |
| --- | --- | --- |
| Main body | 16 px | 16.5 px; article prose 17 px; line-height 1.68–1.72 |
| Secondary descriptions | 14–15.5 px | 15–16 px (card summaries 16, category summaries 15, offering descriptions 16, service summaries 15.5–16, aside copy 15–15.5) |
| Navigation and mega-menu | 12–14.5 px | 15 px primary nav; menu labels/counts/categories 13–14 px; mega-menu type links 14.5 px; mobile drawer 14–15 px |
| Captions and image labels | 12–12.5 px | 14 px (cover caption, feature label, journal visual label, figure captions) |
| Metadata, issue numbers, folios | 12–13 px | 13–14 px (foliios, status, index meta, journal meta, footer meta) |
| Form labels and helper text | 13–14.5 px | Labels 15.5 px, helper text 14.5 px, optional marker 13.5 px, field errors 14 px |
| Buttons and secondary links | 12–15 px | Buttons 15 px (16 large, 14 small); text links 15 px; footer links 15 px |
| Breadcrumbs | 12.5 px | 14 px |
| Status pills | 12.5 px | 13 px, weight 700 |
| Small uppercase labels | 12 px, 0.08 em tracking | 13 px, 0.065 em tracking; sentence case kept for links and buttons |

Line height, paragraph spacing, paragraph max width (prose max 720 px), letter spacing and text padding were checked in the same browser pass.

---

## 6. Accessibility and contrast checks

Checked in the local browser suite (Edge via `playwright-core`) at 1440 px and 390 px on Home, Services, About, Our Work, Resources, a Journal article, Contact, all 12 service pages and three type pages.

- **Contrast:** every visible text node with a solid background is tested. Normal text must reach 4.5:1 and large text 3:1. Result: pass.
- **Contrast problems found and fixed in this pass:**
  - Small accent-coloured text on dark surfaces (blue index numbers, related-card meta, ledger labels, journal numbers) failed (3.6–4.0:1). These now use light text with an accent rule, border or underline, so the colour role stays visible without lowering contrast.
  - White text on the red colour chip was 3.6:1. Red chips now use dark text (about 5.0:1). Blue chips keep light text (4.7:1). Cyan, green, yellow and orange chips use dark text (above 7:1).
- **Colour combinations:** yellow, cyan, green, orange and red are never used as small text on similar bright backgrounds. Where they are text, they sit on dark or light supporting surfaces.
- **Focus:** existing cyan focus rings on dark surfaces and blue focus rings on light paper are kept; keyboard checks cover skip link, menus, accordions, forms, filters and mobile drawer.
- **Images and alt text:** all decorative artwork uses `alt=""` and an `aria-hidden="true"` wrapper. The Our Work SVG uses `role="presentation"` and `focusable="false"`. The official logo keeps its meaningful alt text. Figure captions describe the artwork in words where included. Artwork does not create screen-reader noise.
- **Reduced motion:** artwork reveal and hover zoom respect the existing `prefers-reduced-motion` rules; no new motion was added.

---

## 7. Image performance

| Measure | Result |
| --- | --- |
| Formats | Responsive WebP primary, SVG vector fallback |
| Widths | 480w, 800w, 1248w (cover: 480w, 800w, 1200w) with `sizes` hints |
| File sizes | 480w: 6–13 KB (avg 8 KB); 800w: 11–25 KB (avg 15 KB); 1248w: 22–43 KB (avg 26 KB); SVG 7–11 KB |
| Total library | 57 WebP files = 974 KB; 19 SVG masters = 161 KB (only the needed one per card loads) |
| Largest single file | 43 KB (cover 1200w) |
| Lazy loading | All below-the-fold artwork is `loading="lazy" decoding="async"` |
| Hero priority | Cover artwork, service hero and type hero are `loading="eager"` with `fetchpriority="high"`; exactly one eager image on the homepage |
| Layout stability | Every `<img>` has fixed `width`/`height`; containers use fixed aspect ratios or absolute fill with `object-fit: cover` |
| Removed | Legacy 7 JPEGs (523 KB total) and their paths |
| Mobile | At 390 px the browser selects 480w or 800w files; each page loads 1–3 small WebP files |

Chrome/Edge `currentSrc` observed in the local audit: homepage hero `art-cover-480.webp`, Services cards `art-*-480.webp`, service hero `art-*-480.webp`, About `art-about-800.webp`, Journal cards `art-journal-*-800.webp`. All loaded with natural width greater than zero; no broken images on any audited route.

---

## 8. Final visual QA

Checklist at 390, 768, 1024, 1440 and 1920 px across Home, Services, all 12 service pages, type pages (SEO, SEM addition, Social platform), About, Our Work, Resources, Journal article and Contact:

- No text under 12 px anywhere; metadata ≥ 13 px; captions ≥ 14 px; labels ≥ 15 px.
- No horizontal overflow on audited pages at all five widths.
- No broken or unloaded images at any width (lazy images are loaded by stepping through the page).
- No stretched images: all plates use `object-fit: cover` inside fixed aspect-ratio frames; artwork sits inside frames from 40 px (ledger plate) to full column width.
- No shared artwork between unrelated services; each of the 12 services has a unique `art-*` plate.
- No readability issue from the six-colour palette; contrast checks pass.
- Service pages keep the same layout system and dark editorial look; the accent colour and artwork change per service.

Screenshots are in `docs/screenshots/visual/`:
- Before (captured from production `e5696a8`, 16 files): `before-{home,services,seo,about,our-work,resources,article,contact}-{1440,390}.jpg`.
- After (captured from the local build, 43 files): Home, Services, SEO service, SEM service, Voice Search Advertising type page, About, Our Work, Resources, Journal article and Contact at 1440 and 390; Home and SEM also at 768, 1024 and 1920; full-page shots `after-{home,services,seo,sem,voice-type,about,our-work,resources,contact}-1440-full.jpg`; section shots `after-home-behind-1440.jpg`, `after-home-journal-1440.jpg`, `after-services-catalogue-1440.jpg`, `after-sem-types-1440.jpg`, `after-about-figure-1440.jpg`, `after-resources-cards-1440.jpg`, `after-contact-figure-1440.jpg`, `after-article-figure-1440.jpg`.

Visual review of the after screenshots found one layout defect: the six-colour page-intro ribbon touched the descenders of large headings on the Services, Resources, Our Work and Journal article pages. The ribbon now has a 28 px top margin. The final screenshots were captured after that fix.

---

## 9. Verification results

| Check | Command | Result |
| --- | --- | --- |
| Production build | `VITE_WIX_PARENT_ORIGINS="http://127.0.0.1:4180" npm run build` | Passed (`tsc --noEmit` + Vite build) |
| Node tests | `npm test` | **18/18 passed** (new test: unique artwork per service, responsive WebP files present, legacy JPEGs removed) |
| Browser suite | `node scripts/verify-ui.mjs` | **130/130 passed** after the subsequent interaction and typography polish pass (5 overhaul checks: responsive WebP/priority artwork; 12 unique service plates; interior ribbons and figures; journal category artwork; interior pages at five widths, plus 3 polish checks) |

The browser suite now audits readability and contrast on 24 routes at 1440 px and 390 px (Home, Services, About, Our Work, Resources, Journal article, Contact, all 12 service pages and three type pages), checks all 12 service pages at five widths, checks seven interior pages at five widths, and checks palette purity in built CSS.

---

## 10. Files changed

- **New:** `editorial/public/editorial/art-*.svg` and `art-*-{480,800,1200,1248}.webp` (19 plate masters, 57 WebP files); `editorial/scripts/capture-visual-overhaul.mjs`; `docs/screenshots/visual/*`; this report.
- **Changed:** `editorial/src/components/EditorialArt.tsx` (responsive picture, WebP srcset, lazy/priority, unique variants, recoloured WorkPlate); `editorial/src/components/PageIntro.tsx` (six-colour ribbon); `editorial/src/content/index.ts` (journal art/accent helper); `editorial/src/pages/HomePage.tsx`, `ServicesPage.tsx`, `ResourcesPage.tsx`, `ResourceDetailPage.tsx`, `AboutPage.tsx`, `ContactPage.tsx`, `ServiceDetailPage.tsx`, `ServiceTypePage.tsx`; `editorial/shared/service-registry.mjs` and `.d.mts` (unique `artVariant`); `editorial/src/styles/enhancements.css` (artwork framing, palette roles, readable type scale, contrast corrections); `editorial/scripts/verify-ui.mjs`; `editorial/tests/services.test.mjs`; removed 7 legacy JPEGs.
- **Docs updated:** `editorial/README.md`, `docs/BRANDZY_EDITORIAL_APP.md`, `docs/BRANDZY_DEPLOYMENT.md`, `docs/BRANDZY_TEST_PLAN.md` where counts/routes apply.

---

## 11. Known limitations

- **No photographic imagery.** The image generation service reached its limit and reported that it was busy. The new imagery is original, code-built editorial vector artwork, not stock or AI photography. It fits the requested bold graphic/abstract/geometric direction and is not presented as photography or client work. If real editorial photography is wanted later, it can be added inside the same `EditorialArt` frames.
- **Our Work stays empty.** No client work is published. The archive plate is still an honest empty-frame composition, now in Brandzy colours.
- **Deployed 2026-12-28.** Production runs commit `2b5f1c6` (`brandzy-production-deploy-04`). Local build and browser verification plus 29/29 live preview and production suites passed.
- **Browser and network coverage.** Checks ran in headless Microsoft Edge on the local network. Other browsers and real mobile connections were not tested. File sizes are measured from the built assets; loading on a throttled connection was not simulated.
