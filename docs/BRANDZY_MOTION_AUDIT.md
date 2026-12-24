# Brandzy — Motion, Micro-Interactions & Ambient Glow Audit

**Date:** 2026-12-24  
**Scope:** enhancement pass on `editorial/` — *The Studio Journal*, Issue 01  
**Baseline preserved:** layout, official logo, approved palette, Manrope typography, editorial imagery, copy, routes, service availability, responsive behaviour and contact flow.

---

## 1. Summary

This pass adds a coordinated motion system and subtle blue/cyan atmosphere without changing the publication's design direction.

- **Page transitions:** a 380ms fade-and-rise wrapper on every route.
- **Editorial reveals:** one-shot IntersectionObserver reveals for headings, section labels, lists, cards and article copy, plus staggered groups for The Index, process steps, features, journal lists, services, principles and documentation.
- **Hero entrance:** staggered cover text, a subtle cover-plate scale entrance, folio settle, and a soft image-mask reveal with a gentle 3.5% hover zoom.
- **Ambient glow:** soft blue `#0062F5` and cyan `#009BF9` radial lighting on the cover, service hero and The Next Edition; restrained accent glow on service and feature frames; a stronger contact atmosphere; desktop-only pointer light on the cover, service hero and closing contact feature.
- **Micro-interactions:** button hover/focus/active/disabled states with a small blue/cyan aura, arrow movement, animated nav underlines, accent-lit service rows and cards, and contour-line stroke draws.
- **Accessibility:** `prefers-reduced-motion` removes parallax-like movement, ambient drift, contour draws, pointer light, image zoom and page transitions. Content is visible by default and has a fallback reveal timer.

No new dependency was added. The existing Framer Motion dependency is used for the page transition; simple states use CSS transitions; scroll reveals use IntersectionObserver; ambient light uses CSS radial gradients.

---

## 2. Technical implementation

| Area | Implementation |
| --- | --- |
| Tokens | `src/styles/tokens.css`: `--ease-editorial`, `--ease-soft`, `--ease-in-out`, `--duration-micro/hover/transition`, `--glow-blue*`, `--glow-cyan`; all glow values are rgba tints of approved blue/cyan. |
| Page transitions | `src/App.tsx`: keyed `motion.div.page-transition` (Framer Motion) with `opacity 0 → 1` and `y 12 → 0`, 380ms, `cubic-bezier(0.22, 1, 0.36, 1)`. The new route mounts immediately; old content is removed at once. Reduced-motion visitors get a plain `page-shell`. |
| Scroll reveals | `src/lib/reveal.ts`: `useRevealClass` adds a pending class before paint, reveals once on intersection, and uses a 2600ms safety fallback. No observer or no JavaScript leaves content visible. |
| Reveal primitives | `src/components/Reveal.tsx` and `RevealGroup.tsx`. Groups stagger children through CSS custom properties; no wrapper elements are added inside grids or lists. |
| Contours | `src/components/ContourLines.tsx`: SVG paths use `pathLength="1"`; a one-shot stroke draw runs when the motif enters view. Reduced motion renders the existing static motif. |
| Pointer light | `src/lib/pointerGlow.ts`: only runs on `(hover: hover) and (pointer: fine)` and not when reduced motion is requested. Updates `--glow-x` and `--glow-y` at most once per animation frame. The standard cursor is untouched. |
| Ambient CSS | `src/styles/global.css`: `::before` glows on `.cover`, `.closing-feature`, `.service-hero`; pointer `::after` layers; accent frame shadows; `.editorial-art` mask reveal and hover zoom; button/nav/index/feature/footer states; `.contact-main::before` and `.enquiry-form` glow. |
| Reduced motion | Final `@media (prefers-reduced-motion: reduce)` block removes pending states, ambient drift, draw effects, image transforms, pointer glow, page transitions and scroll motion, and sets delays to zero. |

### Timing and easing

| Motion | Timing |
| --- | --- |
| Micro states / focus / hover | 180–280ms |
| Button and arrow movement | 280ms, `cubic-bezier(0.22, 1, 0.36, 1)` |
| Image hover zoom | 900ms, transform only |
| Section reveal | 620–650ms, opacity + translate3d |
| Stagger step | 35–70ms between children |
| Page transition | 380ms, opacity + translateY |
| Hero entrance | 560–720ms, staggered 20–260ms |
| Ambient drift | 20s cover / 24s closing, slow alternate translation/scale |
| Contour draw | 1500ms, five paths staggered 0–320ms |

---

## 3. Before and after screenshots

All screenshots were captured from the running production build in headless Edge at 1440×900 (desktop) or 390×844 (mobile). They were saved as optimised JPEGs for repository size. "Before" is commit `a732064`; "after" is this pass.

### Cover — ambient blue/cyan lift and hero entrance

| Before | After |
| --- | --- |
| ![Before cover](audit/motion/before/desktop-cover.jpg) | ![After cover](audit/motion/after/desktop-cover.jpg) |

| Before mobile | After mobile |
| --- | --- |
| ![Before mobile cover](audit/motion/before/mobile-cover.jpg) | ![After mobile cover](audit/motion/after/mobile-cover.jpg) |

The after cover adds a soft blue glow behind the composition, a faint cyan secondary glow, and a greenish-blue highlight from the approved artwork. Text remains white on near-black with clear contrast.

### The Index — accent illumination and arrow movement

| Before hover | After hover |
| --- | --- |
| ![Before index hover](audit/motion/before/desktop-index-hover.jpg) | ![After index hover](audit/motion/after/desktop-index-hover.jpg) |

### Featured Stories — image zoom, glow and link affordance

| Before hover | After hover |
| --- | --- |
| ![Before feature hover](audit/motion/before/desktop-feature-hover.jpg) | ![After feature hover](audit/motion/after/desktop-feature-hover.jpg) |

### The Next Edition — stronger blue/cyan contact atmosphere and button glow

| Before hover | After hover |
| --- | --- |
| ![Before closing hover](audit/motion/before/desktop-closing-hover.jpg) | ![After closing hover](audit/motion/after/desktop-closing-hover.jpg) |

The closing feature keeps its approved `#0062F5` base and white text. The cyan/blue and faint white glows are layered behind the content; the CTA remains legible in rest and hover states.

### Service detail, Contact and reduced motion

| Service hero after | Contact mobile after |
| --- | --- |
| ![Service hero after](audit/motion/after/desktop-service.jpg) | ![Contact mobile after](audit/motion/after/mobile-contact.jpg) |

| Reduced motion cover | Reduced motion closing |
| --- | --- |
| ![Reduced motion cover](audit/motion/after/reduced-cover.jpg) | ![Reduced motion closing](audit/motion/after/reduced-closing.jpg) |

Additional before/after frames for navigation hover, About, The Journal article, mobile index, mobile features, mobile menu and mobile closing are in `docs/audit/motion/before/` and `docs/audit/motion/after/`.

---

## 4. Before and after recordings

Short silent WebM recordings were captured with Playwright. Desktop clips cover the cover, nav hover, index hover, feature hover, closing CTA hover, page transition to About and back, service page and journal article. Mobile clips cover the cover, section flow, index/feature/closing scroll, menu open, tap navigation to About and the Contact page.

| Interaction | Before | After |
| --- | --- | --- |
| Desktop 1440×900 | [desktop-interactions.webm](audit/motion/before/desktop-interactions.webm) | [desktop-interactions.webm](audit/motion/after/desktop-interactions.webm) |
| Mobile 390×844 | [mobile-interactions.webm](audit/motion/before/mobile-interactions.webm) | [mobile-interactions.webm](audit/motion/after/mobile-interactions.webm) |

**Review limit:** the recordings were generated by the headless capture run. I reviewed the static screenshots and the automated measurements below; I did not play the video files back in a video player.

---

## 5. Tested widths and results

| Width | Automated checks |
| --- | --- |
| 390px | All 12 routes render cleanly; mobile menu and tap navigation pass; normal-motion home and service page have no horizontal overflow; normal-motion iframe resize at 390 has no overflow. |
| 768px | All 12 routes render cleanly; normal-motion home and service page have no horizontal overflow. |
| 1024px | All 12 routes render cleanly; normal-motion home and service page have no horizontal overflow. |
| 1440px | All 12 routes render cleanly; hover, focus, pointer glow, page transitions and history pass; iframe height matches content; no console or network errors. |
| 1920px | All 12 routes render cleanly; content remains in the 1440px container; normal-motion home and service page have no horizontal overflow. |

The reduced-motion sweep covers all 12 routes at all five widths. Normal-motion overflow checks cover `/` and `/services/search-engine-optimization` at all five widths, at the top and after a full scroll.

---

## 6. Functional test results

Run on 2026-12-24 with Microsoft Edge via `playwright-core`.

| Check | Result |
| --- | --- |
| Clean production build (`npm run build`, no test parent origin in `dist`) | Passed |
| Unit tests (`npm test`) | 8/8 passed |
| Browser verification (`node scripts/verify-ui.mjs`) | **80/80 passed** |
| Original design and functional suite | All 66 original checks still pass |
| New motion checks | 14/14 passed |
| Built CSS palette scan | 14 approved colours; 0 outside palette |
| Secret scan | Passed |
| `git diff --check` | Passed |

New functional checks added:

1. Page transition wrapper and cover/closing ambient blue/cyan glow are active.
2. Contour lines draw once on enter.
3. Cover pointer glow follows the desktop pointer and stays `pointer-events: none`.
4. Primary button hover adds a restrained blue/cyan glow while keeping the label clear.
5. Keyboard focus on a primary button keeps a visible ring and glow.
6. Service index hover illuminates the accent, moves the arrow, and keeps the status label visible.
7. Featured story hover applies a 1.035 scale image zoom, frame glow, and keeps the link visible.
8. Page transitions keep routing and browser history working (forward and back).
9. Normal motion creates no horizontal overflow at 390, 768, 1024, 1440 or 1920.
10. Reduced motion removes pending reveals, ambient drift, draw effects, image transforms and pointer glow.
11. Reduced motion navigation reaches About with immediate content.
12. No console or network errors with reduced motion.
13. Touch device skips pointer glow and supports tap navigation.
14. No console or network errors on touch or desktop motion checks.

Existing checks that remain relevant to motion:

- Scroll reveal starts hidden below the fold and becomes visible once when scrolled into view.
- Direct route load and refresh work for About, dynamic service URLs and journal articles.
- Iframe route navigation, height update after route change, 390px iframe resize, and contact form inside the iframe all pass.
- All local iframe checks run with reduced motion; no iframe height or nested-scroll regression was found.

---

## 7. Acceptance criteria

| Criterion | Result |
| --- | --- |
| 1. Motion consistent across pages | Pass — one shared page-transition wrapper, shared reveal primitives, shared hover/focus tokens and glow rules across all routes. |
| 2. Glows match the official palette | Pass — only rgba values of approved blue `#0062F5`, cyan `#009BF9`, approved white text and dark surfaces; built CSS still has only 14 approved hex colours. |
| 3. Hover states work without animation | Pass — tests confirm status labels and links remain visible while accent, arrow, zoom and glow change. |
| 4. Touch interactions work | Pass — touch context opens the menu, taps About and reaches the page; pointer glow is not enabled on coarse pointers. |
| 5. Reduced motion works | Pass — no page transition class, no pending reveals, no ambient animation, no contour draw class, no image transform and no pointer glow. |
| 6. No content hidden or inaccessible | Pass — content is visible by default; one-shot reveals have a fallback timer; closing title is visible immediately under reduced motion. |
| 7. No animation creates horizontal overflow | Pass — normal-motion checks at all five widths; reduced-motion all-route sweep at all five widths. |
| 8. Page transitions preserve routing and history | Pass — direct URLs, forward/back navigation, refresh and iframe in-frame routing verified. |
| 9. Existing 66/66 verification suite still passes | Pass — suite expanded to 80/80; all original checks pass. |
| 10. Production build completes | Pass — clean build succeeded after the final CSS changes. |

---

## 8. Known limitations and outstanding items

- **Wix embedding is still not live-tested.** The local cross-origin iframe harness passes, but the connected Wix app still has no page/editor or publish tools. Do not claim Wix compatibility until tested on a real Wix page.
- **No public HTTPS deployment.** No hosting credentials or target host were provided.
- **Recordings were not played back in a video player.** They are captured artifacts; the static screenshots and measurements were reviewed.
- **Browser coverage is Edge on Windows.** Safari, Firefox and the Wix editor frame were not tested. Pointer glow depends on `(hover: hover) and (pointer: fine)`, which is supported in current browsers.
- **Ambient drift is CSS transform motion.** It is disabled below 900px and under reduced motion. I did not measure GPU usage; the effect uses two pseudo-elements and transform-only keyframes. Closing glow still runs while offscreen on desktop unless the browser throttles it.
- **Bundle size increased.** The main JS bundle moved from 315.7KB (98.9KB gzip) to 439.4KB (139.2KB gzip), and CSS from 74.0KB (13.1KB gzip) to 86.6KB (15.5KB gzip). Framer Motion was already a dependency; it now sits in the shared entry chunk for page transitions instead of being isolated in the reveal chunk.
- **Previously documented product limits remain:** Brevo email is not configured, legal pages are drafts marked `noindex`, Our Work is an honest empty state, editorial images are original generated still-life art, and actual live Wix embedding/HTTPS deployment remain pending. See [`BRANDZY_DESIGN_AUDIT.md`](BRANDZY_DESIGN_AUDIT.md).
