# Brandzy — Service Hierarchy Display: All Categories Expanded by Default

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Exact commit:** the commit that adds this report. Run `git log -1 --format=%H -- docs/BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`.  
**Status:** Built and verified locally. **Not deployed to production.** Wix, `main` and PR #1 were not changed.

Related: [`BRANDZY_SERVICE_TAXONOMY.md`](BRANDZY_SERVICE_TAXONOMY.md), [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md), [`BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`](BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md).

---

## 1. Problem fixed

On the 12 service pages, the taxonomy section used single-open accordions. On first load only the first category was open. Every other category showed as a collapsed row with a plus icon. For Search Engine Marketing, 10 of 15 entries were hidden until the visitor opened categories by hand.

Now every service page opens with **every category expanded**. Every sub-service and type name, its short description, its source label, its offering names and its "Open page" link are in the page at first load and visible through normal scrolling.

Before evidence: `docs/screenshots/visual/after-sem-1440-full.jpg` (previous pass) shows only "Search campaigns" open and three collapsed categories for Search Engine Marketing.

## 2. What changed

- **State** (`editorial/src/pages/ServiceDetailPage.tsx`): the single `openCategoryId` / `openTypeId` state was replaced with `collapsedCategories` (starts empty) and `openTypeIds` (starts empty). All categories render open on first paint. The category header still has a button with `aria-expanded` as an optional convenience to collapse or reopen one category; it never starts collapsed.
- **Visible entry structure**: each type entry now always shows:
  - a numbered label (`01.01`, `01.02`, … within the category),
  - the sub-service name as a heading (`h4` under the category `h3`),
  - its source label (`Reference sub-service` or `Brandzy addition`),
  - its short description (always visible),
  - all specific offering names as tags (always visible),
  - an `Offering details` toggle with `aria-expanded` and `aria-controls`,
  - an `Open page` link to the individual type route.
- **Expandable detail**: the toggle opens the longer offering descriptions, one block per offering, inside the entry. It does not hide the entry name, description or offering names. Multiple entries can be open at once. This works for an entry in the last category without opening any parent.
- **Copy**: the section deck now reads "All categories, sub-services and types are shown below. Open any entry for its offering details, or open its page for the full description."
- **Visual layout** (`enhancements.css` final "SERVICE HIERARCHY — EXPANDED BY DEFAULT" block):
  - Each category is a separate bordered section with a 5 px service-accent left rule and a 5 px top rule in its category colour.
  - Category index blocks and type number underlines cycle the six Brandzy colours in order: blue, cyan, green, yellow, orange, red. Text on blue is light; text on cyan, green, yellow, orange and red is dark, so every block passes contrast.
  - Each entry is a spacious card: number, name with source chip, 16 px description, offering tag row, then actions.
  - Categories with six or more entries use a two-column card grid on wide screens (Analytics and Reporting categories with 16 and 19 types; Social Media Marketing "Platforms we handle" with 8). Other categories use single-column cards. Cards stack to one column on narrower screens.
  - Mobile (390 px) places the number above the name and actions in one row; type descriptions stay 16 px and offering tags stay 13.5 px. No text is shrunk to fit.
  - Ledger sidebar keeps the category jump links and counts.
- **Taxonomy data untouched**: no entries were removed, renamed, merged or simplified. All 162 types, 40 categories, 324 offerings, source labels, service numbers, availability inheritance, type routes, Social Media Marketing platform entries and mapped services, and the full 15-entry Search Engine Marketing hierarchy are unchanged from commit `5ab2e44`.

## 3. Inventory and rendered content by service

| Service | Categories | Types visible at load | Offering names visible at load | Categories with grid layout |
| --- | ---: | ---: | ---: | --- |
| 01 SEO | 5 | 19 | 38 | none |
| 02 Analytics and Reporting | 2 | 35 | 70 | both (16 and 19 types) |
| 03 Content Marketing | 3 | 15 | 30 | none |
| 04 Branding and Creative Design | 3 | 10 | 20 | none |
| 05 Website Design and Development | 3 | 9 | 18 | none |
| 06 Social Media Marketing | 5 | 21 | 42 | Platforms we handle (8) |
| 07 Performance Marketing | 3 | 9 | 18 | none |
| 08 Affiliate Marketing | 3 | 6 | 12 | none |
| 09 Video Marketing | 3 | 8 | 16 | none |
| 10 Email Marketing | 3 | 8 | 16 | none |
| 11 Search Engine Marketing | 4 | 15 | 30 | none |
| 12 Influencer Marketing | 3 | 7 | 14 | none |
| **Total** | **40** | **162** | **324** | |

Search Engine Marketing on first load, with no clicks: 4 categories expanded, 15 sub-service names visible in order (Search campaigns 5, Display and retargeting 4, Local, mobile and voice 5, Commerce search 1), 30 offering names visible. The 15th entry, Voice Search Advertising, keeps its "Brandzy addition" label and Planned status inherited from the parent service.

## 4. Accessibility and readability

- Category buttons keep `aria-expanded` and `aria-controls`; all start `aria-expanded="true"`. Enter and Space collapse and reopen them.
- Type detail buttons keep `aria-expanded` and `aria-controls`; panels mount only when open.
- "Open page" links use the route's accessible label (`Open the <name> page`).
- Keyboard focus rings are unchanged (blue on paper). Hover and focus change border and text to brand blue (contrast 5.1:1 on the card surface).
- Text sizes: names 18 px desktop / 17 px mobile; descriptions 16 px; offering tags 13.5 px; source and category metadata 13–13.5 px; detail toggle 14 px; open link 14.5 px desktop / 14 px mobile; offering detail descriptions 15.5 px.
- All new text and colour blocks pass the contrast audit (normal text ≥ 4.5:1). Coloured backgrounds use light text on blue and dark text on cyan, green, yellow, orange and red.

## 5. Verification of the rendered result

The browser suite (`editorial/scripts/verify-ui.mjs`) now checks the rendered DOM against the registry for every service, not only that the data exists in source.

For each of the 12 services, at 1440 px:
1. Every category has `aria-expanded="true"` and a mounted panel on first load, with its summary visible.
2. Rendered category order, names, summaries; type order, names, descriptions, offering names, source labels and "Open page" hrefs equal the registry inventory exactly.
3. Rendered type count equals the service's type count and offering count equals the registry offering count; all names, descriptions and offering tags have layout boxes and are not hidden.
4. The last entry in the last category can open its detail panel with offering names and descriptions, then close again, with no parent category click.
5. Clicking that entry's "Open page" link reaches the type route and shows the correct title.
6. No console or network errors, no horizontal overflow.

Search Engine Marketing is checked separately with no clicks: 4 expanded categories, 15 visible names in registry order, 30 visible offering names, count label "15 sub-services", no overflow. Social Media Marketing checks 5 expanded categories, 21 types and all 8 visible platforms without a click. A keyboard check confirms initial expanded state, Enter to collapse a category, Space to reopen it, and Enter/Space on a type detail toggle.

At 390 px, all 12 services are loaded fresh and checked: every category expanded, every type name visible at the registry count, every offering name visible at the registry count, no horizontal overflow. On Search Engine Marketing at 390 px, the detail toggle for the last category's entry is opened and its two offering blocks are visible with no overflow.

| Check | Command | Result |
| --- | --- | --- |
| Production build | `VITE_WIX_PARENT_ORIGINS="http://127.0.0.1:4180" npm run build` | Passed |
| Node tests | `npm test` | **18/18 passed** |
| Browser suite | `node scripts/verify-ui.mjs` | **130/130 passed** after the subsequent interaction and typography polish pass |

## 6. Screenshots

All in `docs/screenshots/hierarchy/` and captured from the local build. Each file is the complete `04 / Sub-services and types` section for that service, with all categories expanded.

- Desktop 1440 px, 12 files: `seo-1440-hierarchy.jpg`, `analytics-and-reporting-1440-hierarchy.jpg`, `content-marketing-1440-hierarchy.jpg`, `branding-and-creative-design-1440-hierarchy.jpg`, `website-design-and-development-1440-hierarchy.jpg`, `social-media-marketing-1440-hierarchy.jpg`, `performance-marketing-1440-hierarchy.jpg`, `affiliate-marketing-1440-hierarchy.jpg`, `video-marketing-1440-hierarchy.jpg`, `email-marketing-1440-hierarchy.jpg`, `search-engine-marketing-1440-hierarchy.jpg`, `influencer-marketing-1440-hierarchy.jpg`.
- Mobile 390 px, the same 12 names with `-390-hierarchy.jpg`.
- Search Engine Marketing extra: `search-engine-marketing-1440-types-viewport.jpg` (first screen of the section, category 1 open with visible entries), `search-engine-marketing-1440-detail-open.jpg` and `search-engine-marketing-390-detail-open.jpg` (offering detail expanded).
- Previous collapsed state for comparison: `docs/screenshots/visual/after-sem-1440-full.jpg`.

## 7. Files changed

- `editorial/src/pages/ServiceDetailPage.tsx` — expanded-by-default state, category palette classes, visible entry structure with descriptions and offering tags, detail toggle and open link.
- `editorial/src/styles/enhancements.css` — final "SERVICE HIERARCHY — EXPANDED BY DEFAULT" block and responsive rules.
- `editorial/scripts/verify-ui.mjs` — rendered-inventory checks for all 12 services on desktop and mobile, SEM and Social no-click checks, keyboard check, new readability selectors.
- `editorial/scripts/capture-hierarchy.mjs` — screenshot capture for this pass.
- `docs/BRANDZY_SERVICE_HIERARCHY_DISPLAY.md` this report; `docs/screenshots/hierarchy/*`; related docs updated with the new check count.

## 8. Limitations

- Inline offering descriptions stay behind the per-entry "Offering details" toggle. Offering names are always visible. Showing every description at once would add about 324 paragraphs to service pages (Analytics and Reporting alone has 70 offerings) and is not needed to discover what Brandzy offers.
- Checks ran in headless Microsoft Edge on the local network. Other browsers were not tested. Deployed to production on 2026-12-28 at commit `2b5f1c6` (`brandzy-production-deploy-04`); live suites 29/29 preview and production.
