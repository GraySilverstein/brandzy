# Brandzy — Interaction and Typography Polish

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Exact commit:** the commit that adds this report. Run `git log -1 --format=%H -- docs/BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`.  
**Status:** Built, verified locally and **deployed to production** on 2026-12-28 at commit `2b5f1c6f70f6659373c63fc290021b5a7ef22f41` (`brandzy-production-deploy-04`, operation `a073d7af-f494-4766-8f19-e5c8251b2151`; live suites 29/29 preview and production). Wix, `main` and PR #1 were not changed.

Related: [`BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md), [`BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`](BRANDZY_SERVICE_HIERARCHY_DISPLAY.md), [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](BRANDZY_TAXONOMY_UPGRADE_REPORT.md).

---

## 1. Goal

A focused visual polish across the existing site. No hierarchy, content or functionality was changed:

- every interactive element responds visibly to hover, keyboard focus and press;
- secondary and supporting copy is heavier and brighter on dark and light surfaces;
- one reusable motion and focus language replaces unrelated one-off effects;
- layout, glow, shadow and motion stay inside their containers;
- `prefers-reduced-motion` removes travel and zoom but keeps state feedback.

All 12 services, 40 categories, 162 types, 324 offering names, canonical order, source labels, official logo, six brand colours and existing routes are unchanged.

## 2. Interaction system

Tokens added in `editorial/src/styles/tokens.css`:

- timing: `--interaction-fast: 180ms`, `--interaction-base: 240ms`;
- easing: `--interaction-ease: cubic-bezier(0.2, 0.75, 0.25, 1)`;
- depth: `--interaction-shadow-dark` (black shadow + cyan ring + blue glow) and `--interaction-shadow-paper` (ink shadow + blue ring);
- readable text levels: `--text-secondary: #d0d0d0`, `--text-supporting: #c0c0c0` (`#a3a3a3` stays the muted metadata colour).

The reusable layer is appended to `editorial/src/styles/enhancements.css` under `INTERACTION & TYPOGRAPHY POLISH`. It uses:

- **Cards**: lift `-4px` to `-5px`, ring and shadow, image zoom to `1.055` with saturation and brightness lift, arrow nudge.
- **Rows and entries**: `-2px` lift or `4px` sideways shift, tinted background, accent rule and shadow, without changing padding.
- **Buttons**: solid blue base (replacing the low-contrast blue-to-cyan gradient), cyan hover fill with dark text, `-2px` lift, glow, distinct pressed scale and inset shadow, icon nudge.
- **Navigation**: animated cyan/blue/green underbar, brighter text, chevron rotation, mega-menu row slide and accent rule, cyan pill toggles, mobile-drawer slide and accent bar.
- **Controls**: filter pills, detail toggles, category headers, form inputs and submit buttons get lifted/pressed states and hover/focus borders.
- **Links**: text links, type-page links, category links, social links, footer links, legal links and the footer logo get colour, underline indicator, arrow movement or lift feedback.
- **Keyboard parity**: every hover treatment has a `:focus-visible` equivalent; cards use `:focus-within` so focusing an inner link or toggle gives the same card lift. Focus rings are 2px `var(--focus)` (cyan) on dark surfaces and blue on paper, with 3px offset.
- **Pressed states**: distinct `:active` scale/inset styles on buttons, links, rows, cards, toggles and drawer entries.
- **No layout shift**: hover never changes padding or size. The old `.index-row` and mega-menu padding shifts are locked to their base values; movement uses transforms only.
- **Touch**: hover travel is neutralised under `@media (hover: none)`; no content or control is hidden behind hover. The mobile drawer keeps all 12 services and all types visible/expandable as before.
- **Reduced motion**: a final `@media (prefers-reduced-motion: reduce)` block removes transforms and image zooms for every new interaction while colour, border and shadow feedback remain.

## 3. Components updated

| Group | Components |
| --- | --- |
| Home and editorial | `.cover__actions .btn`, `.cover-plate` frame and art, `.nav-link`, `.nav-services__trigger`, `.nav-cta`, `.menu-toggle`, `.index-row` (row, number bar, title, arrow, summary), `.editors-note` links, `.journal-lead` visual and body, `.journal-list__item`, `.feature-story` cards and art, `.closing-feature` links |
| Services catalogue (paper) | `.filter-button` (default, hover, active), `.service-card` (lead and normal, `.service-card__num`, visual, image), `.service-card__toggle`, `.service-card__type-links a`, `.text-link` |
| Service hierarchy | `.taxonomy-group__trigger`, `.taxonomy-group__mark`, `.taxonomy-group__title`, `.taxonomy-group__summary`, `.taxonomy-type` cards, `.taxonomy-type__trigger`, `.taxonomy-type__mark`, `.taxonomy-type__name`, `.taxonomy-type__link`, `.taxonomy-type__offering-tags li`, `.taxonomy-offerings li`, `.taxonomy-mappings li a`, `.taxonomy-type__more a`, `.service-related-strip__grid > a`, `.related-card` |
| Type pages | `.type-context__links a`, `.type-context__current`, related cards, `.taxonomy-offerings` items, `.taxonomy-availability` labels, breadcrumb links, enquiry form controls |
| Navigation and mega-menu | `.services-dropdown .services-mega__link`, `.services-mega__toggle`, `.services-mega__chevron`, `.services-mega__type-links a`, `.services-mega__all`, `.services-dropdown__footer a`, `.masthead__logo`, `.nav-bar__mark`, `.mobile-drawer__link`, `.mobile-drawer__close`, `.mobile-drawer__service`, `.mobile-drawer__service-toggle`, `.mobile-drawer__type-links a`, `.mobile-drawer__type-all` |
| Journal, work and cards | `.journal-card` (lead and normal, visual, image, heading link, footer link), `.journal-next-card`, `.feature-story`, `.related-card`, `.not-found__card`, `.work-empty__visual`, `.work-empty__copy .btn`, `.behind__visual` |
| Contact and footer | `.contact-grid__link` and arrow, `.contact-figure`, `.closing-feature__points`, `.contact-grid--closing .contact-grid__heading`, `.footer__column a`, `.footer__meta a`, `.footer__legal a`, `.footer__logo-link`, `.footer__blurb`, `.footer__colophon`, `.footer__bottom p`, `.footer__issue` |
| Forms | `.field input`, `.field select`, `.field textarea`, `.enquiry-form` controls, `.checkbox`, `.btn` submit and success actions |
| Shared utility | `.btn` variants (`.btn--blue`, `.btn--ink`, `.btn--ghost-light`, `.btn--paper`, `.btn--paper-on-blue`), `.text-link`, `.skip-link`, focus-visible rule for all links, buttons, fields and `[tabindex]` |

## 4. Typography and contrast

### 4.1 Weight and colour changes

- Body and supporting text on every page now resolves to Manrope 500 or 600. No paragraph, list item, definition value, caption or small label renders at 450 or below (except 25 large decorative display entries at 300, down from the prior mix of 450 body copy).
- Baseline audit of the same routes counted **1,081 small text runs and 345 body text runs at weight 450**. After the pass, the audit reports **0 dark-surface text runs and 0 light-surface text runs at weight ≤450**.
- Dark surfaces: secondary descriptions use `#d0d0d0` (weight 500) and supporting copy uses `#c0c0c0` (weight 500); metadata stays `#a3a3a3` but is raised to weight 500–600 so it reads as intentional, muted information. Small labels and availability data use weight 500–600.
- Light paper surfaces: descriptions stay dark ink (`#202020` / `#050505`) at weight 500; no pale grey copy remains on paper.
- Contrast fixes from the baseline audit:
  - `.issue-bar__muted`: white on blue raised from 3.66:1 to 4.76:1 (solid `#f5f5f5`, weight 600).
  - `.closing-feature__points` and closing feature copy: raised from 3.88:1 to 4.76:1 (solid `#f5f5f5`).
  - `.contact-grid--closing .contact-grid__heading`: raised from 3.25:1 to 4.76:1 (solid `#f5f5f5`).
  - `.btn--blue` / `.btn--ink`: default fill changed from the blue-to-cyan gradient (white text over cyan ≈ 2.9:1) to solid `#0062f5` (white text 4.76:1); hover uses cyan fill with `#050505` text (≈ 7.5:1).
- Decorative `.service-card__num` outline text is marked `aria-hidden="true"` in `ServicesPage.tsx`; it is not read as content.
- Official six-colour brand palette is unchanged. The only added hex values are the two neutral supporting greys `#d0d0d0` and `#c0c0c0`, now registered in the palette audit (16 approved colours in built CSS).

### 4.2 Rendered audit results

A Playwright audit composited alpha colours and ancestor backgrounds, ignored reveal-pending elements and decorative gradients, and checked all text on 9 routes at 1440 and 390 (home, services, 12 service pages, type pages, journal, work, about, contact, article):

| Audit | Before | After |
| --- | ---: | ---: |
| Low-contrast text items | 104 items / 7 unique selectors | **0** |
| Dark text runs at weight ≤450 | 1,081 small + 345 body | **0** |
| Light text runs at weight ≤450 | included above | **0** |

## 5. Visual quality assurance

Tested with headless Microsoft Edge through `playwright-core` against the local build at `http://127.0.0.1:4173`.

**Widths:** 390, 768, 1024, 1440, 1920 px.

**Routes inspected:** homepage; all 12 service pages; type pages (SEO type, SEM Voice Search Advertising, Social platform); resources index and journal article; Our Work; About; Contact; footer; mega-menu; mobile drawer.

**For each interaction state checked:** default/hover/focus-visible/active or pressed; return to rest; text readability during the state; shadow/glow clipping; horizontal overflow; layout stability.

Checks added to `editorial/scripts/verify-ui.mjs` (existing 127 checks preserved):

1. **Rendered subtext audit** at 1440 and 390 across 8 route types: alpha-composited contrast, minimum 500 weight on paragraphs/lists/definitions/captions, 500–600 supporting classes, solid blue CTA fill, zero contrast or weight failures.
2. **Interaction states** across nav, hero CTA, index rows, mega-menu links/toggles/type links, service cards, category headers, type entries, detail toggles, type links, related cards, offering items, journal cards, type-context links, contact inputs/buttons, footer/social/logo, and mobile drawer. Each group is checked for a visible hover delta, matching `:focus-visible`/`:focus-within` feedback, and distinct pressed state.
3. **Hover layout and clipping** at all five widths on home, services, service hierarchy and resources cards: height unchanged, padding unchanged, no horizontal overflow, no clipping by overflow parents. Reduced-motion context checks that travel/zoom are `none` while depth feedback stays.

**Screenshot sets:**

- `docs/screenshots/polish/before-*.jpg` — 42 files from the baseline build at commit `be8dc23` (before this pass): 18 baseline page shots plus 24 interaction states.
- `docs/screenshots/polish/after-*.jpg` — 44 files from the final build after this pass: the same 18 baseline pages plus 26 interaction states. The two extra after-only states are the home journal lead hover and the type-page offering item hover, which needed corrected capture selectors after the before run.
- Baseline pages (1440 and 390 each): `home`, `services`, `seo`, `voice-type`, `resources`, `our-work`, `about`, `contact`, `article`.
- Interaction states at 1440 (and mobile drawer at 390): nav link hover, mega-menu link hover, mega-menu type link hover, mobile menu open, hero CTA hover, index row hover, home journal lead hover, feature story hover, services filter hover, service card hover, card toggle hover, category header hover, service entry hover, detail toggle hover, type-page link hover, related card hover, service CTA hover, resources journal card hover, type-context link hover, offering item hover, contact submit hover, footer link hover, footer social link hover, keyboard focus on nav link, detail toggle and service card toggle.

**Result summary:** `npm test` 18/18; `node scripts/verify-ui.mjs` **130/130 passed**; local build clean. Representative before/after screenshots were reviewed for hover lift, glow containment, text readability and mobile drawer layout.

## 6. Files changed

- `editorial/src/styles/tokens.css` — new neutral text tokens and shared interaction timing/shadow tokens.
- `editorial/src/styles/enhancements.css` — final interaction and typography polish layer, including reduced-motion and touch rules; contrast fixes for blue panels.
- `editorial/src/pages/ServicesPage.tsx` — decorative `.service-card__num` marked `aria-hidden="true"`.
- `editorial/scripts/verify-ui.mjs` — palette allow-list updated for the two neutral greys; three new polish checks (rendered subtext, interaction states, hover layout/reduced motion).
- `editorial/scripts/capture-polish.mjs` — reproducible before/after screenshot capture for baseline pages and interaction states.
- `docs/screenshots/polish/` — before and after screenshots.
- `docs/BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md` — this report.
- Related docs updated with the new check count: `editorial/README.md`, `docs/BRANDZY_EDITORIAL_APP.md`, `docs/BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`, `docs/BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`, `docs/BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`, `docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md`, `docs/BRANDZY_DEPLOYMENT.md`, `docs/BRANDZY_CONTACT_AUDIT.md`.

## 7. Limitations

- Checks ran in headless Microsoft Edge on the local machine. Safari, Firefox, real touch devices and slow network conditions were not tested.
- Built and verified locally, then deployed to production on 2026-12-28 (`https://brandzy-owdhuw.freebuff.site`, commit `2b5f1c6`). Production was previously on `e5696a8`; rollback tag `production-checkpoint-2026-12-28` points to `e5696a8`. Wix was not touched.
- Hover travel and image zoom are disabled for `prefers-reduced-motion: reduce` and for `hover: none`; visual hover screenshots were captured with normal motion in desktop Edge.
- `.service-card__num` is a large transparent outline numeral; its `aria-hidden` removal from text contrast checks is intentional because it is decorative, matching the existing art labels.
