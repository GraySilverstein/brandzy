# Brandzy — Reference Extraction Audit and Coverage Comparison

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Reference:** https://nikhithareddygurra.wixsite.com/tailored-marketing-1  
**Machine-readable baseline:** `editorial/shared/reference-inventory.mjs` (used by automated tests)

This audit re-extracts every service entry on the reference website from scratch. It does not rely on the earlier 148-type pass.

---

## 1. How the reference was inspected

- Every page in the reference service navigation was opened in a real browser at 1440px: `blank` (Services), `blank-1` to `blank-11`, `about-us` and `contact`.
- Pages were scrolled to load all lazy content. The page markup was checked for accordions, dropdowns, tabs, expandable sections and buttons: **the reference has no expandable service controls.** No hidden service text exists behind any control.
- Each service page contains one heading and one infographic chart image. The original full-size chart images were downloaded and inspected in zoomed tiles, not thumbnails:
  - `blank-3` Search Engine Marketing Services — `207648_0ca304d305784a969d8a296f38194ad8~mv2.png` (1254×1254)
  - `blank-4` Specialized SEO Services — `207648_ce169e4795d244aba84c496c24bf6a03~mv2.png` (1254×1254)
  - `blank-5` Analytics Services — `207648_f25f440c28584bd886f7a6ac9cd1bf93~mv2.png` (1254×1254)
  - `blank-9` Content Marketing Services — `207648_8ed60c50373e44d19f98986a1df3bdba~mv2.png` (1536×1024)
  - `blank-10` Social Media Marketing Services — `207648_2207c639cf0d4503b6ba097326e47822~mv2.png` (1536×1024)
  - `blank-11` Reporting Services — `207648_86c340e6ed3244d9865723f75246571f~mv2.png` (1536×1024)
- `blank-6` (Email Marketing), `blank-7` (Affiliate Marketing) and `blank-8` (Video Marketing) were opened and verified empty: no heading, no chart, no list.
- The Services overview page (`blank`) provides one sentence per card for 8 services. Those sentences are recorded in `reference-inventory.mjs` but are not sub-services.
- The reference publishes **no descriptions, deliverables or nested types beneath its chart items**, and **no individual sub-service pages**. Each chart is a single flat level of items under one service heading. Brandzy therefore adds the explanation and offering detail for each item (marked `expanded`), and adds the hierarchy level the reference does not provide.

---

## 2. Comparison table — before this pass

"Before" means the implemented taxonomy at commit `db3a0bc` (148 types).

| Main service | Reference sub-services | Currently implemented (before) | Missing (before) | Action |
| --- | ---: | ---: | ---: | --- |
| SEO | 19 | 19 (19 reference) | 0 | Complete — no change |
| Analytics and Reporting | 35 (16 Analytics + 19 Reporting) | 35 (35 reference) | 0 | Complete — no change |
| Content Marketing | 15 | 15 (15 reference) | 0 | Complete — no change |
| Branding and Creative Design | No reference page (0) | 10 (Brandzy-authored) | — | Keep Brandzy content, mark as Brandzy-authored |
| Website Design and Development | No reference page (0) | 9 (Brandzy-authored) | — | Keep Brandzy content, mark as Brandzy-authored |
| Social Media Marketing | 15 sub-services + 8 platforms (23 entries) | 13 sub-services + 0 platform entries; 2 sub-services only as separate services 09 and 12 | 2 sub-services not shown under 06 + 8 platform entries | Add 8 platform entries; show the 2 mapped sub-services under 06 with links to dedicated services 09 and 12 |
| Performance Marketing | No reference page (0) | 9 (4 Brandzy + 5 reference SEM items placed here) | 5 reference SEM items under the wrong parent | Move the 5 SEM items to Search Engine Marketing (11); replace with Brandzy-authored types |
| Affiliate Marketing | Page exists but is empty (0) | 6 (Brandzy-authored) | — | Keep Brandzy content, mark as Brandzy-authored |
| Video Marketing | Page exists but is empty (0); reference Social lists "Video Marketing" | 8 (Brandzy-authored) | — | Keep Brandzy content; record Social mapping |
| Email Marketing | Page exists but is empty (0) | 8 (Brandzy-authored) | — | Keep Brandzy content, mark as Brandzy-authored |
| Search Engine Marketing | 15 bubbles, 14 labelled names (number 11 absent; second 09 bubble unlabelled) | 9 under 11 (5 more were under Performance Marketing 07) | 5 labelled names under the wrong parent; 15th chart slot unlabelled | Move all 5 labelled names into 11; add one Brandzy-authored type for the 15th slot |
| Influencer Marketing | No dedicated reference service (0); reference Social lists "Influencer Marketing" | 7 (Brandzy-authored) | — | Keep Brandzy content; record Social mapping |
| **Total** | **98 named sub-services + 8 platforms = 106 reference-listed entries** | **148 types** (100 reference-sourced, 48 Brandzy) | **5 misplaced SEM entries, 2 Social sub-services not shown under 06, 8 platforms missing, 1 unlabelled SEM slot** | **Resolved in this pass** |

---

## 3. Comparison table — after this pass

| Main service | Reference sub-services | Implemented (after) | Missing (after) | Action / status |
| --- | ---: | ---: | ---: | --- |
| SEO | 19 | 19 types (19 reference) | 0 | Complete |
| Analytics and Reporting | 35 | 35 types (35 reference) | 0 | Complete |
| Content Marketing | 15 | 15 types (15 reference) | 0 | Complete |
| Branding and Creative Design | No reference page | 10 types (0 reference, 10 Brandzy) | — | Brandzy-authored |
| Website Design and Development | No reference page | 9 types (0 reference, 9 Brandzy) | — | Brandzy-authored |
| Social Media Marketing | 15 sub-services + 8 platforms | 13 reference types + 8 reference platform types + 2 mapped links to services 09 and 12 | 0 | Complete: all 15 sub-service names and all 8 platforms appear on the 06 page |
| Performance Marketing | No reference page | 9 types (0 reference, 9 Brandzy) | — | Brandzy-authored; no SEM duplication |
| Affiliate Marketing | Page empty | 6 types (0 reference, 6 Brandzy) | — | Brandzy-authored |
| Video Marketing | Page empty; Social item maps here | 8 types (0 reference, 8 Brandzy) | — | Brandzy-authored; mapped from Social item 9 |
| Email Marketing | Page empty | 8 types (0 reference, 8 Brandzy) | — | Brandzy-authored |
| Search Engine Marketing | 15 bubbles / 14 labelled names | 15 types (14 reference + 1 Brandzy: Voice Search Advertising) | 0 | Complete: all 14 labelled names under 11, 15 chart slots filled |
| Influencer Marketing | No dedicated service; Social item maps here | 7 types (0 reference, 7 Brandzy) | — | Brandzy-authored; mapped from Social item 5 |
| **Total** | **98 named sub-services + 8 platforms = 106 entries** | **162 types: 104 reference-sourced type entries + 58 Brandzy additions; plus 2 mapped dedicated services = 106 reference entries** | **0** | **Every reference entry is represented** |

**Totals**

| Measure | Count |
| --- | ---: |
| Reference-derived type entries (`source: 'reference'`) | 104 |
| Reference entries mapped to dedicated services (`Video Marketing`, `Influencer Marketing`) | 2 |
| **Total reference-listed entries represented** | **106** (98 named sub-services + 8 platforms) |
| Brandzy-authored type entries (`source: 'brandzy'`) | 58 |
| **Total implemented service types** | **162** |
| Total type routes | 162 |
| Reference pages that are empty | 3 (`blank-6`, `blank-7`, `blank-8`) |
| Brandzy services with no reference page | 4 (04, 05, 07, 12) |

---

## 4. Complete extracted inventory

Exact labels are preserved, including spelling, ampersands and punctuation. Numbers are the printed numbers on the charts.

### 01 SEO — `blank-4` "Specialized SEO Services" — 19 entries

| Printed no. | Extracted label | Brandzy source |
| --- | --- | --- |
| 1 | On-Page SEO | reference |
| 2 | Off-Page SEO | reference |
| 3 | Technical SEO | reference |
| 4 | Local SEO | reference |
| 5 | Ecommerce SEO | reference |
| — | Enterprise SEO | reference |
| 7 | AI SEO | reference |
| 8 | Agentic AI SEO | reference |
| 9 | LLM Optimization (Large Language Model SEO) | reference |
| 10 | Link Building SEO | reference |
| 11 | Hyperlocal SEO / Hyperlocal Marketing | reference |
| 12 | Multilingual SEO | reference |
| 13 | JavaScript SEO | reference |
| — | SEO Audit | reference |
| — | Google Penalty Recovery SEO | reference |
| 16 | Mobile SEO | reference |
| 17 | Content SEO | reference |
| 18 | Video SEO | reference |
| 19 | Image SEO | reference |

Chart anomaly: printed numbers 6, 14 and 15 do not appear; the three unnumbered cards carry the labels Enterprise SEO, SEO Audit and Google Penalty Recovery SEO. No name is invented for the missing numbers.

### 02 Analytics and Reporting — `blank-5` "Analytics Services" (16) + `blank-11` "Reporting Services" (19) — 35 entries

| Printed no. | Analytics Services | Brandzy source |
| --- | --- | --- |
| 1 | Website Analytics | reference |
| 2 | SEO Analytics | reference |
| 3 | Social Media Analytics | reference |
| 4 | PPC / Paid Ads Analytics | reference |
| 5 | Conversion Rate Analytics | reference |
| 6 | Email Marketing Analytics | reference |
| 7 | Content Performance Analytics | reference |
| 8 | E-commerce Analytics | reference |
| 9 | Customer Behavior Analytics | reference |
| 10 | Competitor Analytics | reference |
| 11 | ROI & Revenue Analytics | reference |
| 12 | Mobile Analytics | reference |
| 13 | Real-Time Analytics | reference |
| 14 | Audience & Demographic Analytics | reference |
| 15 | Marketing Funnel Analytics | reference |
| 16 | Predictive Analytics | reference |

| Printed no. | Reporting Services | Brandzy source |
| --- | --- | --- |
| 1 | Website Traffic Reporting | reference |
| 2 | SEO Performance Reporting | reference |
| 3 | PPC Advertising Reporting | reference |
| 4 | Social Media Performance Reporting | reference |
| 5 | Content Marketing Reporting | reference |
| 6 | Email Marketing Reporting | reference |
| 7 | Lead Generation Reporting | reference |
| 8 | Conversion Rate Reporting | reference |
| 9 | Google Ads Reporting | reference |
| 10 | Social Media Ads Reporting | reference |
| 11 | ROI (Return on Investment) Reporting | reference |
| 12 | Competitor Analysis Reporting | reference |
| 13 | Brand Awareness Reporting | reference |
| 14 | E-commerce Performance Reporting | reference |
| 15 | Campaign Performance Reporting | reference |
| 16 | Customer Engagement Reporting | reference |
| 17 | Local SEO Reporting | reference |
| 18 | Marketing Funnel Reporting | reference |
| 20 | Monthly/Weekly Performance Reporting | reference |

Chart anomaly: Reporting Services has no item numbered or labelled 19. The gap is documented, not filled with an invented name.

### 03 Content Marketing — `blank-9` "Content Marketing Services" — 15 entries

| Printed no. | Extracted label | Brandzy source |
| --- | --- | --- |
| 01 | Blog Content | reference |
| 02 | Social Media Content | reference |
| 03 | Video Content Marketing | reference |
| 04 | Email Marketing Content | reference |
| 05 | Infographics | reference |
| 06 | SEO Content | reference |
| 07 | Podcast Content | reference |
| 08 | E-books & Guides | reference |
| 09 | Case Studies | reference |
| 10 | User-Generated Content (UGC) | reference |
| 11 | Webinars & Live Sessions | reference |
| 12 | Interactive Content | reference |
| 13 | Memes & Trend-Based Content | reference |
| 14 | Whitepapers & Research Reports | reference |
| 15 | Landing Page Content | reference |

### 06 Social Media Marketing — `blank-10` "Social Media Marketing Services" — 15 sub-services + 8 platforms

| Printed no. | Extracted label | Implemented as | Brandzy source |
| --- | --- | --- | --- |
| 1 | Social Media Strategy | type `social-media-strategy` under 06 | reference |
| 2 | Social Media Management | type `social-media-management` under 06 | reference |
| 3 | Content Creation & Marketing | type `content-creation-marketing` under 06 | reference |
| 4 | Paid Social Media Advertising | type `paid-social-media-advertising` under 06 | reference |
| 5 | Influencer Marketing | mapped link on 06 to dedicated service 12 (Influencer Marketing) | reference |
| 6 | Brand Awareness Campaigns | type under 06 | reference |
| 7 | Lead Generation Marketing | type under 06 | reference |
| 8 | Social Media SEO | type under 06 | reference |
| 9 | Video Marketing | mapped link on 06 to dedicated service 09 (Video Marketing) | reference |
| 10 | Community Management | type under 06 | reference |
| 11 | Analytics & Performance Tracking | type under 06 | reference |
| 12 | Reputation Management | type under 06 | reference |
| 13 | E-commerce Social Media Marketing | type under 06 | reference |
| 14 | Local Business Social Media Marketing | type under 06 | reference |
| 15 | Personal Branding | type under 06 | reference |

Section "PLATFORMS WE HANDLE" — implemented as the "Platforms we handle" category under 06, each with its own page:

| Extracted platform | Type id | Brandzy source |
| --- | --- | --- |
| Facebook | `facebook` | reference |
| Instagram | `instagram` | reference |
| LinkedIn | `linkedin` | reference |
| YouTube | `youtube` | reference |
| X (Twitter) | `x-twitter` | reference |
| Pinterest | `pinterest` | reference |
| Snapchat | `snapchat` | reference |
| WhatsApp | `whatsapp` | reference |

Mapping decision: the reference lists Influencer Marketing and Video Marketing under Social Media Marketing. Brandzy already has dedicated primary services 09 Video Marketing and 12 Influencer Marketing and keeps their names, order and status unchanged. To show all 15 reference names under their reference parent without duplicate type pages, the 06 page displays the two names as mapped links to those dedicated services. The automated test checks both the mapping and the absence of duplicate types.

### 11 Search Engine Marketing — `blank-3` "Search Engine Marketing Services" — 15 bubbles, 14 labelled names

| Printed no. | Extracted label | Brandzy source |
| --- | --- | --- |
| 01 | Pay-Per-Click (PPC) Advertising | reference |
| 02 | Search Ads | reference |
| 03 | Display Advertising | reference |
| 04 | Remarketing / Retargeting Ads | reference |
| 05 | Shopping Ads | reference |
| 06 | Local Search Marketing | reference |
| 07 | Mobile Search Marketing | reference |
| 08 | Video Search Advertising | reference |
| 09 | Voice Search Marketing | reference |
| 09 (second bubble, no label) | — (microphone icon, duplicate number, no text) | Brandzy addition fills the slot: "Voice Search Advertising" (`source: 'brandzy'`) |
| 10 | Non-Branded Search Campaigns | reference |
| 12 | Geo-Targeted Advertising | reference |
| 13 | Competitor Keyword Advertising | reference |
| 14 | Performance-Based SEM | reference |
| 15 | E-commerce Search Marketing | reference |

Chart anomalies: number 11 is absent; a second 09 bubble repeats the microphone icon with no label. The chart has 15 bubbles but only 14 labels. Brandzy implements all 14 labelled names under Search Engine Marketing (11) and adds one clearly marked Brandzy type, "Voice Search Advertising", for the 15th slot. The 15th type is **not** presented as a reference label.

### Services with no reference service list

| Service | Reference finding | Implemented |
| --- | --- | --- |
| 04 Branding and Creative Design | No page | 10 Brandzy-authored types |
| 05 Website Design and Development | No page | 9 Brandzy-authored types |
| 07 Performance Marketing | No page | 9 Brandzy-authored types |
| 08 Affiliate Marketing | `blank-7` exists but is empty | 6 Brandzy-authored types |
| 09 Video Marketing | `blank-8` exists but is empty; the name is a Social chart item (mapped) | 8 Brandzy-authored types |
| 10 Email Marketing | `blank-6` exists but is empty | 8 Brandzy-authored types |
| 12 Influencer Marketing | No dedicated page; the name is a Social chart item (mapped) | 7 Brandzy-authored types |

### Reference overview card sentences (not sub-services)

| Reference card | Sentence |
| --- | --- |
| Search Engine Optimization | "Elevate your rankings and drive organic traffic with proven SEO strategies." |
| Affiliate Marketing | "Scale your reach through strategic partnerships and affiliate networks." |
| Social Media Marketing | "Build community and drive engagement across all social platforms." |
| Video Marketing | "Capture attention with high-impact video content that tells your story." |
| Analytics and Reporting | "Gain deep insights into your performance with detailed analytics and reporting." |
| Content Marketing | "Tell your brand's story with compelling content that engages and converts." |
| Email Marketing | "Nurture leads and drive sales with personalized email campaigns." |
| Search Engine Marketing | "Drive immediate results with targeted search engine advertising." |

---

## 5. Source labels (`reference` / `brandzy` / `expanded`)

Every category and type in `editorial/shared/service-taxonomy.mjs` now carries a source:

| Field | Values | Meaning |
| --- | --- | --- |
| `type.source` | `reference` | The exact name is listed on a reference chart under this service (or under the mapped service for the two Social items). |
| `type.source` | `brandzy` | Added by Brandzy. The reference does not list it. |
| `type.detailSource` | `expanded` | Description and offerings are Brandzy-written explanations of a reference item. They keep the reference item's meaning and add no new claim about the reference. |
| `type.detailSource` | `brandzy` | Description and offerings are Brandzy-authored for a Brandzy item. |
| `category.source` | `expanded` | Brandzy editorial grouping of reference items. The grouping is not on the reference. |
| `category.source` | `brandzy` | Brandzy grouping for a Brandzy-defined service. |

The module load validation rejects unknown source values and rejects any type that claims `reference` inside a Brandzy-defined service. Type pages show the source ("Reference sub-service" or "Brandzy addition") in the "at a glance" card.

---

## 6. Missing entries before implementation and how they were resolved

| Missing or misplaced item (before) | Resolution |
| --- | --- |
| Display Advertising (reference SEM 03) was under Performance Marketing (07) | Moved to 11 Search Engine Marketing, category "Display and retargeting" |
| Remarketing / Retargeting Ads (reference SEM 04) was under 07 | Moved to 11, category "Display and retargeting" |
| Shopping Ads (reference SEM 05) was under 07 | Moved to 11, category "Display and retargeting" |
| Video Search Advertising (reference SEM 08) was under 07 | Moved to 11, category "Display and retargeting" |
| Performance-Based SEM (reference SEM 14) was under 07 | Moved to 11, category "Search campaigns" |
| 15th SEM bubble (unlabelled duplicate 09) had no entry | Added "Voice Search Advertising" as a Brandzy addition (`source: 'brandzy'`) with a note |
| Influencer Marketing (reference Social 5) was not shown on the 06 page | Shown on 06 as a mapped link to dedicated service 12; mapping recorded in data and tested |
| Video Marketing (reference Social 9) was not shown on the 06 page | Shown on 06 as a mapped link to dedicated service 09; mapping recorded in data and tested |
| PLATFORMS WE HANDLE: Facebook, Instagram, LinkedIn, YouTube, X (Twitter), Pinterest, Snapchat, WhatsApp | Added as 8 reference types in the "Platforms we handle" category under 06, each with its own page |
| Performance Marketing (07) lost its 5 SEM items | Rebuilt as 9 Brandzy-authored types grounded in the existing Brandzy Performance Marketing copy |
| Per-entry source labels were missing | Added `source` and `detailSource` to every type and `source` to every category; validated on load and in tests |

---

## 7. Verification

- `npm test` — **18/18 passed** (the added visual test checks unique artwork per service, responsive WebP files and removal of legacy JPEGs). New tests compare `reference-inventory.mjs` with the implemented taxonomy entry by entry:
  - every extracted reference name exists under its reference service (or in the recorded dedicated-service mapping);
  - every type that claims `source: 'reference'` exists in the extracted inventory;
  - counts for all 12 services match the reviewed numbers;
  - Social has 21 types (13 + 8 platforms) and 2 mappings; SEM has 15 types (14 reference + 1 Brandzy); Performance Marketing has no reference items and no duplicated SEM names;
  - empty pages and missing services are Brandzy-authored and say so;
  - 162 unique type routes and no duplicate type names.
- `node scripts/verify-ui.mjs` — local Edge suite, **130/130 passed**: previous 117 checks plus SEM 15-entry page check, Social 15-name + 8-platform page check, mega-menu SEM/Social disclosure check, the Voice Search Advertising type-page source check, 5 visual-overhaul checks (responsive WebP and priority artwork, 12 unique service plates, interior ribbons and figures, journal category artwork, interior pages at five widths), the expanded-hierarchy check (every category and sub-service visible at load on all 12 services at desktop and mobile), and 3 interaction/typography polish checks (rendered subtext contrast and weights, hover/focus/pressed states, hover layout stability and reduced motion at five widths). Type-page checks also verify the category in the breadcrumb and the source label.
- `npm run build` — passed.
- Screenshots of the expanded hierarchy: `docs/screenshots/taxonomy/after-hierarchy-sem-display-1440.jpg`, `after-hierarchy-sem-voice-1440.jpg`, `after-hierarchy-social-mappings-1440.jpg`, `after-hierarchy-social-platforms-1440.jpg`, `after-hierarchy-voice-type-1440.jpg`, `after-hierarchy-voice-type-390.jpg`. The full set of after screenshots was re-captured from the 162-type local build.

Deployed to production on 2026-12-28 at commit `2b5f1c6` (`brandzy-production-deploy-04`, operation `a073d7af-f494-4766-8f19-e5c8251b2151`; preview and production live suites 29/29 each). Wix was not modified. `main` and PR #1 were not touched.
