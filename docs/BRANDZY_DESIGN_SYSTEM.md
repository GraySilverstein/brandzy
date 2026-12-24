# Brandzy Design System

**Status:** Design system defined for the native Wix rebuild. The token file is `wix-native/design-tokens.css`; the content it supports is in `wix-native/content/`.
**Date:** 2026-12-24
**Authority:** The four-colour palette was supplied as hex values in the rebuild directive. Only the Brandzy logo image (`1552 × 1013` RGB PNG) was attached to this task; no separate four-colour reference image was present, so the hex table was treated as the source palette.

---

## 1. Brand Identity

Brandzy is a **digital marketing studio**. It serves businesses, startups, e-commerce brands and organisations.

It is not a software product, an AI platform, a dashboard, or a marketing command centre. The identity must communicate:

- sophistication and creative confidence;
- editorial elegance and strategic thinking;
- professionalism and modern digital craft;
- honest, measurable work.

**Voice:** clear, calm, direct. Short sentences. No inflated agency claims, invented awards, fake client names, fake statistics or guaranteed results.

**Visual idea:** a restrained editorial studio. Deep Dark Void grounds the page, Maui Mist sections give breathing room, Dark Maroon is the recurring signature, and Shining Knight supports quietly. Whitespace, typography and composition carry the character; effects do not.

**The logo is the only multicolour exception.** Its blue-green-yellow-orange-red gradient stays inside the logo only. Do not copy the rainbow into buttons, backgrounds, icons, borders or text gradients.

---

## 2. Exact Colour Palette

| Colour | Hex | RGB | Primary role |
| --- | --- | --- | --- |
| **Dark Void** | `#0C0C0C` | 12, 12, 12 | Main dark background, hero, dark editorial sections, footer, form-on-dark |
| **Dark Maroon** | `#390007` | 57, 0, 7 | Signature brand accent, CTA surfaces, feature sections, active states, highlights |
| **Maui Mist** | `#F0F4F5` | 240, 244, 245 | Light sections, primary text on dark, cards, form cards |
| **Shining Knight** | `#9BA0AB` | 155, 160, 171 | Secondary text on dark, borders, dividers, muted panels, metadata |

Colour distribution (intended hierarchy):

1. Dark Void: primary foundation.
2. Maui Mist: primary contrasting light surface.
3. Dark Maroon: distinctive signature, used with controlled repetition.
4. Shining Knight: restrained support only.

### 2.1 Derived tokens (documented, derived only from the four colours)

| Token | Value | Derivation | Use |
| --- | --- | --- | --- |
| `--bz-surface-raised` | `#161617` | Dark Void + 7% Shining Knight | Raised dark cards |
| `--bz-surface-muted` | `#202122` | Dark Void + 14% Shining Knight | Dark input fields, muted panels |
| `--bz-surface-maroon-hover` | `#4B181F` | Dark Maroon + 10% Maui Mist | Hover on maroon buttons |
| `--bz-surface-maroon-deep` | `#2E0308` | Dark Maroon + 25% Dark Void | Pressed/footer accent band |
| `--bz-surface-light-muted` | `#EBEFF1` | Maui Mist + 6% Shining Knight | Light cards on Maui Mist |
| `--bz-text-on-light-muted` | `rgba(12,12,12,0.76)` → `#434444` on Maui Mist | Dark Void at 76% over Maui Mist | Secondary paragraphs on light |
| Borders (dark) | `rgba(155,160,171,0.28)` / `0.48` | Shining Knight with alpha | Hairlines and card outlines |
| Borders (light) | `rgba(12,12,12,0.14)` | Dark Void with alpha | Hairlines on light |
| Focus on dark | `#F0F4F5` | Maui Mist | 2px focus ring on dark surfaces |
| Focus on light | `#390007` | Dark Maroon | 2px focus ring on light surfaces |

Do not invent other colours. No pastel palette, no SaaS blue, no purple/pink accents, no decorative green success colour, no pure white (`#FFFFFF`) or pure black (`#000000`) as palette replacements.

---

## 3. Colour Usage Rules

### Verified contrast ratios (WCAG 2.2)

| Foreground | Background | Ratio | Result |
| --- | --- | ---: | --- |
| Maui Mist `#F0F4F5` | Dark Void `#0C0C0C` | 17.66:1 | Passes AAA |
| Maui Mist `#F0F4F5` | Dark Maroon `#390007` | 16.11:1 | Passes AAA |
| Maui Mist `#F0F4F5` | Shining Knight `#9BA0AB` | 2.37:1 | **Fails — do not use** |
| Shining Knight `#9BA0AB` | Dark Void `#0C0C0C` | 7.46:1 | Passes AAA |
| Shining Knight `#9BA0AB` | Dark Maroon `#390007` | 6.81:1 | Passes AA/AAA |
| Shining Knight `#9BA0AB` | Maui Mist `#F0F4F5` | 2.37:1 | **Fails — decorative only** |
| Dark Maroon `#390007` | Dark Void `#0C0C0C` | 1.10:1 | **Fails — surfaces, not text** |
| Dark Void `#0C0C0C` | Dark Maroon `#390007` | 1.10:1 | **Fails — do not use** |
| Dark Maroon `#390007` | Maui Mist `#F0F4F5` | 16.11:1 | Passes AAA |
| Dark Void `#0C0C0C` | Maui Mist `#F0F4F5` | 17.66:1 | Passes AAA |
| Dark Void `#0C0C0C` | Shining Knight `#9BA0AB` | 7.46:1 | Passes AAA |
| Secondary light text `#434444` | Maui Mist `#F0F4F5` | 8.82:1 | Passes AAA |
| Maui Mist `#F0F4F5` | Maroon hover `#4B181F` | 13.08:1 | Passes AAA |

### Rules

- **Dark Void surfaces:** body text Maui Mist; secondary text Shining Knight; headings Maui Mist; links/active state Maui Mist with a Dark Maroon underline or accent bar. Never put Dark Maroon text on Dark Void.
- **Dark Maroon surfaces:** all text Maui Mist or Shining Knight. Never put Dark Void text on Dark Maroon.
- **Maui Mist surfaces:** headings Dark Maroon or Dark Void; body Dark Void; secondary text `rgba(12,12,12,0.76)`; links Dark Maroon underlined. Never put Shining Knight or Maui Mist text on Maui Mist.
- **Shining Knight surfaces:** use sparingly as a supporting panel with Dark Void text or Dark Maroon headings. Do not place Maui Mist text on it for normal-size copy. Prefer not to place the logo on it at small sizes.
- **Dark Maroon:** use for the primary CTA, active navigation indicator, section highlights, emphasis words, rules, and selected section backgrounds. Keep it controlled: one dominant maroon moment per screen view is usually enough.
- **Alternate dark and light sections** to create rhythm; do not make every section a separate coloured block.
- **No gradients** outside the logo. No neon glows, no coloured shadows.

### Correct / incorrect usage

| Correct | Incorrect |
| --- | --- |
| Maui Mist body copy on Dark Void hero | Dark Maroon paragraph text on Dark Void |
| Dark Maroon button with Maui Mist label | Dark Void label on Dark Maroon button |
| Maui Mist section with Dark Maroon H2 and Dark Void body | Shining Knight body text on Maui Mist |
| Shining Knight metadata and 1px dividers on dark | Shining Knight used as a page background or large hero surface |
| One maroon feature section between neutral sections | Every section maroon or a rainbow gradient bar |
| Logo in original gradient on Dark Void | Recreating the wordmark in Cormorant Garamond |

---

## 4. Typography System

**Selected pairing (evaluated for contrast of voice):**

- **Display / editorial headings:** **Cormorant Garamond** (weights 500, 600; italic 500 for selected emphasis). Elegant, high-contrast serif used for hero and section headlines, pull moments and large numerals.
- **Body / UI / navigation / buttons / forms:** **Manrope** (weights 400, 500, 600, 700). Clean geometric sans for readable body copy and functional text.

Both are Google Fonts and can be selected in Wix theme typography settings.

**Rules:**

- Use Cormorant Garamond only for headings and display numerals, never for body copy, forms, buttons or navigation.
- Use Manrope for body, labels, buttons, metadata and navigation.
- Avoid heavy bold: display headings at 500–600; body at 400; buttons and labels at 600.
- Limit uppercase to small eyebrows and short labels (`12px`, letter-spacing `0.16em`). Never set paragraphs or headings in all caps.
- Keep paragraph width at 60–68 characters. Body line-height 1.65. Display line-height 1.04–1.1.
- Do not use oversized type that pushes the message below the fold on mobile.

### Type scale

| Token | Role | Size | Line height | Font |
| --- | --- | --- | --- | --- |
| `--bz-size-display-xl` | Hero H1 | `clamp(3rem, 6.2vw, 5.25rem)` (48 → 84px) | 1.04 | Cormorant Garamond 500/600 |
| `--bz-size-display-lg` | Page H1 | `clamp(2.5rem, 4.8vw, 4rem)` (40 → 64px) | 1.06 | Cormorant Garamond 500/600 |
| `--bz-size-h2` | Section H2 | `clamp(2rem, 4vw, 3.25rem)` (32 → 52px) | 1.1 | Cormorant Garamond 500/600 |
| `--bz-size-h3` | Card / service H3 | `clamp(1.375rem, 2.2vw, 1.75rem)` (22 → 28px) | 1.18 | Cormorant Garamond 600 |
| `--bz-size-h4` | Small heading | `1.25rem` (20px) | 1.3 | Manrope 600 |
| `--bz-size-lead` | Intro paragraph | `clamp(1.0625rem, 1.5vw, 1.25rem)` (17 → 20px) | 1.6 | Manrope 400 |
| `--bz-size-body` | Body | `1rem` (16px) | 1.65 | Manrope 400 |
| `--bz-size-small` | Small body / captions | `0.875rem` (14px) | 1.55 | Manrope 400/500 |
| `--bz-size-eyebrow` | Eyebrow / label | `0.75rem` (12px), tracking `0.16em`, uppercase | 1.4 | Manrope 700 |

Mobile H1 minimum is 48px (two to three lines preferred). No paragraph smaller than 14px on mobile.

---

## 5. Spacing Scale

Base unit 4px. Use only these steps for layout and component spacing:

| Token | px | Typical use |
| --- | ---: | --- |
| `--bz-space-1` | 4 | Icon gap, tight inline |
| `--bz-space-2` | 8 | Label gap, small chips |
| `--bz-space-3` | 12 | Input inner padding, metadata gap |
| `--bz-space-4` | 16 | Button padding gap, body rhythm |
| `--bz-space-5` | 24 | Card inner gap, grid gap (mobile) |
| `--bz-space-6` | 32 | Card padding, grid gap |
| `--bz-space-7` | 48 | Heading to content, component groups |
| `--bz-space-8` | 64 | Large component spacing |
| `--bz-space-9` | 80 | Section inner groups |
| `--bz-space-10` | 96 | Section padding (tablet) |
| `--bz-space-11` | 128 | Section padding (desktop) |
| `--bz-space-12` | 160 | Large editorial section padding |

**Layout tokens:** container `1240px` (wide `1360px`), gutter `clamp(20px, 5vw, 64px)`, section vertical padding `clamp(80px, 10vw, 160px)`, paragraph measure `68ch`, 12-column grid with 24–32px gaps.

---

## 6. Component Patterns

### 6.1 Navigation

- Height: 76px desktop, 64px mobile; Dark Void background with 1px bottom hairline (`rgba(155,160,171,0.24)`). On scroll, keep solid Dark Void (no heavy blur).
- Left: header logo (`brandzy-logo-header.png`) at 150–180px wide desktop and 128–150px mobile; clear space at least half the logo height.
- Centre/right: Home, About, Services, Our Work, Resources, Contact in Manrope 500, 15px, Maui Mist. Active state: Maui Mist text plus a 2px Dark Maroon underline/indicator; hover: Shining Knight → Maui Mist transition.
- Services dropdown: two groups (Core services, Brand and growth) plus "View all 12 services". Surface: Dark Void with 1px Shining Knight border, 12px radius, 24px padding. Dropdown opens on click and keyboard (Enter/Space/Arrow), closes on Escape and outside click; focus returns to the trigger.
- Primary CTA: "Let's Talk" pill button, Dark Maroon background, Maui Mist text. It is always visible on desktop; inside the mobile drawer on mobile.
- Mobile: full-screen Dark Void drawer; close button 44×44px; links 20px Manrope; CTA at bottom; body scroll locked while open; focus trapped in the drawer.

### 6.2 Cards

| Token | Dark card | Light card | Maroon feature card |
| --- | --- | --- | --- |
| Surface | `#161617` (raised) or transparent | `#EBEFF1` / Maui Mist | `#390007` |
| Border | 1px `rgba(155,160,171,0.28)` | 1px `rgba(12,12,12,0.14)` | 1px `rgba(240,244,245,0.22)` |
| Radius | 12px | 12px | 16px |
| Padding | 28–32px | 28–32px | 40–56px |
| Heading | Maui Mist | Dark Maroon | Maui Mist |
| Body | Shining Knight / Maui Mist | Dark Void | Maui Mist |
| Hover | Border `rgba(155,160,171,0.48)`, `translateY(-2px)` | Border `rgba(12,12,12,0.28)` | Slight lift only on pointer devices |

Do not make all cards identical. The homepage services section uses four featured editorial cards plus a compact list for the remaining services.

### 6.3 Services catalogue and detail template

- **Catalogue:** featured services first (large cards with number, status, title, summary, "Explore service" link); remaining services in a compact two-column index with number, title, short summary and status. Status labels are always written (not colour-only).
- **Detail page:** breadcrumb; eyebrow `0X · Core/Additional service`; status pill with text; H1; summary; primary CTA "Discuss [service]" → enquiry form on the page; secondary link back to all services. Sections: What it is · Who it is for · Problems addressed · What we deliver · Process · Expected outcomes · Limitations and dependencies · Enquiry form · Related services.
- Planned services must show the **Planned** label and a "Register interest" CTA; they must not look available.

### 6.4 Forms

- Contact section: Dark Void background with a Maui Mist form card (or a Dark Void form with raised inputs; the light card is the default for contrast and clarity).
- Labels above inputs, Manrope 600 14px; optional fields marked "optional" in Shining Knight/Dark Void muted text.
- Inputs: minimum height 48px, radius 8px, 16px text (prevents mobile zoom), visible label, placeholder as example only.
- Focus: 2px Dark Maroon outline with 2px offset on light; 2px Maui Mist outline on dark. Never remove outlines.
- Error: text below the field in Dark Maroon with bold label and `aria-describedby`; do not rely on colour alone.
- Status region: `role="status"` / `aria-live="polite"` above the submit button.
- Submit: Maroon button; disabled during send with label "Sending…"; success replaces the status text and resets fields; errors keep entered values.
- Honeypot: hidden field `#hpField` (visually hidden, not `display:none` if bots check; 0 height, off-screen, `tabindex="-1"`, `autocomplete="off"`).
- Consent: required checkbox with link to the Privacy Policy; never pre-ticked.

### 6.5 Footer

Dark Void, 1px Shining Knight top border with a 4px Dark Maroon accent line above it. Four zones: brand blurb + footer logo (full lockup with tagline, 200–240px wide); Studio links; Services links; Get in touch links. Bottom bar: copyright + legal links. Do not include social links until verified.

### 6.6 Editorial elements

- Eyebrow: 12px Manrope 700 uppercase, Shining Knight on dark / Dark Void muted on light, preceded by a 24px Dark Maroon rule (2px high).
- Numbered markers: Cormorant Garamond numerals in Dark Maroon or Shining Knight; large but restrained (32–48px).
- Rules/dividers: 1px Shining Knight at 24–48% alpha on dark; 1px Dark Void at 14% on light.

---

## 7. Button Variants

| Variant | Background | Text | Border | Hover | Use |
| --- | --- | --- | --- | --- | --- |
| Primary | `#390007` | `#F0F4F5` | none | `#4B181F` | "Let's Talk", form submit, key CTAs |
| Secondary on dark | transparent | `#F0F4F5` | 1px `rgba(240,244,245,0.45)` | background `rgba(240,244,245,0.08)` | "Explore Services" in hero |
| Secondary on light | transparent | `#0C0C0C` | 1px `rgba(12,12,12,0.45)` | background `rgba(12,12,12,0.06)` | Secondary action on Maui Mist |
| Maroon outline on light | transparent | `#390007` | 1px `#390007` | background `#390007`, text `#F0F4F5` | Secondary action beside dark maroon hierarchy |
| Text link | none | `#F0F4F5` on dark / `#390007` on light | none | underline, 2px offset | Inline links, "View all services" |
| Disabled | `#390007` at 45% opacity | `#F0F4F5` at 70% | none | no change | Form sending state |

All buttons: Manrope 600, 15px, height 44–52px, horizontal padding 24–28px, radius pill (`999px`) or 4px; choose pill for consistency. Minimum touch target 44×44px. Text is never uppercase. Include a visible focus ring (2px, 2px offset) in the surface's focus colour.

---

## 8. Surface Treatments

- **Dark editorial surface:** Dark Void `#0C0C0C`; optional raised cards `#161617`; hairlines Shining Knight alpha 0.28.
- **Maroon feature band:** Dark Maroon `#390007` full-width section for "Why Brandzy" and selected calls to action; Maui Mist text; generous padding (96–128px); optional oversized Cormorant Garamond quote/statement as the single focal element. Avoid using maroon as a small decorative strip only — give it one confident section.
- **Light editorial surface:** Maui Mist `#F0F4F5`; Dark Void body; Dark Maroon headings; light cards `#EBEFF1`; hairline Dark Void alpha 0.14.
- **Supporting neutral panel:** Shining Knight `#9BA0AB` only for small supporting panels (e.g. process connectors, meta strips) with Dark Void text. Do not make it a page background.
- **No glassmorphism wall, no neon, no coloured glows.** Shadows are neutral: `0 18px 40px rgba(12,12,12,0.28)` on light cards; `0 24px 64px rgba(12,12,12,0.42)` on lifted dark cards. Do not add blur filters beyond a standard sticky header background.

---

## 9. Animation Principles

- **Purpose:** reveal hierarchy and confirm interaction. Motion must never compete with reading.
- **Allowed:** section reveals (opacity 0→1 + translateY 14px, 600–700ms, ease-out), staggered children (60–80ms), dropdown fade/slide 160–200ms, button hover colour/opacity 180ms, restrained card lift 2px on hover-capable devices, smooth image opacity transition, loading/sending states with text and a simple indicator.
- **Avoid:** constant background animation, looping video backgrounds, neon glow pulses, aggressive parallax, custom cursors, flashing, floating objects, heavy blur, animating large text blocks.
- **Reduced motion:** `prefers-reduced-motion: reduce` disables transforms and shortens durations to near-zero; content is visible without animation. In Wix, respect the site-wide reduced-motion setting or use a small custom-code guard if motion is added through CSS.
- **Performance:** animate only `opacity` and `transform`; no layout-triggering animations; keep mobile reveals light. No GSAP or Framer Motion dependency is needed in a native Wix site; use Wix's built-in entrance effects sparingly or CSS through supported custom code.

---

## 10. Accessibility Rules (WCAG 2.2 AA minimum)

1. Use the contrast table in §3. Do not use Shining Knight text on Maui Mist or Dark Maroon text on Dark Void.
2. Every interactive element is reachable by keyboard and shows a visible focus indicator (`2px` solid, `2px` offset).
3. Each page has one H1; headings follow a logical order; never skip levels for visual size.
4. Provide a "Skip to content" link as the first focusable element.
5. Images have meaningful `alt`; decorative elements use empty `alt` or `aria-hidden="true"`.
6. Navigation marks the current page with `aria-current="page"`.
7. Dropdown triggers use `aria-expanded` and `aria-controls`; Escape closes; focus returns to the trigger.
8. Mobile drawer traps focus, closes on Escape, and restores focus; background scroll is locked.
9. Forms: visible labels (not placeholder-only), clear error text linked with `aria-describedby`, status messages in a live region, touch targets ≥ 44×44px.
10. Status labels (Available / Ready · Key Pending / Planned) are written in text and never communicated by colour alone.
11. Video or audio content (if added later) needs captions/transcripts.
12. Respect `prefers-reduced-motion`.
13. Test at 200% browser zoom; content must remain readable without horizontal scrolling.
14. Links that open a new tab include a visible or screen-reader hint.

---

## 11. Responsive Design Rules

Verify at `1920 × 1080`, `1440 × 900`, `1024 × 768`, `390 × 844` and `375 × 812`.

| Breakpoint | Behaviour |
| --- | --- |
| ≥ 1440px | Max container 1240px centred; 12-column grid; hero two columns (7/5); desktop nav; section padding up to 160px |
| 1024–1439px | Container fluid with 40–48px gutters; hero two columns; service index two columns; cards 3-up → 2-up as needed |
| 640–1023px | Nav collapses to mobile drawer; hero stacks (headline, text, CTAs, panel); cards 2-up; featured service cards 1–2 columns |
| ≤ 639px | Single column; H1 48px; body 16px; section padding 80px; full-width buttons in hero; cards stack; process steps become a vertical sequence; footer columns stack; no horizontal overflow |

- Mobile must be designed intentionally: larger tap targets, short lines, a clear CTA near the top and bottom, and no hover-only content.
- Images use consistent crops; never distort the logo. Logo uses header variant at 128–150px minimum width on mobile.
- Tables (if any) scroll or reflow into stacked blocks; avoid horizontal page scroll.
- Test the mobile drawer with keyboard and screen reader behaviour where possible.

**Wix note:** Wix Studio has responsive breakpoints; Wix Editor uses a desktop plus mobile editor. Build desktop first, check tablet, then set mobile explicitly rather than relying on automatic shrinking.

---

## 12. Brand Logo Assets and Placement

**Source:** attached `image.png` — 1552 × 1013 RGB PNG, pure black background, no alpha. It is the authoritative logo reference. It was **not** redrawn, recoloured, cropped destructively or replaced with typeset text. The original is preserved at `brand-assets/logo/brandzy-logo-original.png`.

**Background removal:** colour-aware matte (local-brightness coverage estimate plus un-premultiply against black) and connected-component isolation for the symbol. Verified on all four brand colours in `brand-assets/qa/logo-background-check.png` and `logo-symbol-background-check.png`; no black rectangular background or dark fringe appears.

| Asset | File | Dimensions / mode | Use |
| --- | --- | --- | --- |
| Original master (untouched) | `brand-assets/logo/brandzy-logo-original.png` | 1552 × 1013, RGB | Archive / source |
| Primary transparent lockup | `brand-assets/logo/brandzy-logo-primary-transparent.png` | 1458 × 534, RGBA, 32px clear space | General brand use, hero moments, press |
| Header lockup | `brand-assets/logo/brandzy-logo-header.png` | 900 × 230, RGBA | Navigation (B + wordmark, no tagline) |
| Footer lockup | `brand-assets/logo/brandzy-logo-footer.png` | 1200 × 431, RGBA | Footer (complete lockup with tagline) |
| Symbol only | `brand-assets/logo/brandzy-logo-symbol.png` | 512 × 512, RGBA (symbol centred) | Compact contexts, loading marks, app icon source |
| Favicon | `brand-assets/icons/favicon.ico` (16/32/48 embedded), `favicon-16x-16.png`, `favicon-32x-32.png` | RGBA, Dark Void rounded tile | Browser tab |
| Apple touch icon | `brand-assets/icons/apple-touch-icon.png` | 180 × 180, RGB, Dark Void | iOS home screen |
| App icons | `brand-assets/icons/icon-192.png`, `icon-512.png` | 192 / 512, RGB, Dark Void | PWA / app icon |
| Web manifest | `brand-assets/icons/site.webmanifest` | JSON | PWA metadata |

**Placement:**

- **Navigation:** top-left; header lockup at 150–180px wide desktop, 128–150px mobile; clear space ≥ half the logo height; on Dark Void. Never place the wordmark in a box with a border.
- **Hero:** use the header lockup at 150–200px wide or the symbol at 56–72px near the brand introduction; it must not compete with the H1 or exceed roughly one quarter of the hero width.
- **Footer:** footer lockup (complete with tagline) at 200–240px wide on Dark Void; tagline must remain legible at that size.
- **Mobile:** use the header lockup at 128–150px; use the symbol-only variant only where the wordmark cannot fit (favicons, compact app contexts, tiny drawer headers if needed).
- **Browser identity:** upload favicon assets to Wix site settings/brand settings; set theme colour `#0C0C0C`; use symbol icons for PWA/app contexts.

**Visibility QA:**

| Background | Result | Guidance |
| --- | --- | --- |
| Dark Void `#0C0C0C` | Strong contrast for all gradient colours | Preferred default |
| Dark Maroon `#390007` | Visible; red end of gradient has the least contrast | Use at larger sizes; avoid tiny placement |
| Maui Mist `#F0F4F5` | Clean; no black halo after matte | Acceptable for light sections |
| Shining Knight `#9BA0AB` | Visible but least separated | Avoid unless required |

**Do not:** stretch, rotate, crop the logo, add drop shadows/outlines/glows, recolour the gradient to maroon, typeset "Brandzy" in Cormorant as a substitute, or spread the rainbow gradient into UI components.

---

## 13. Wix Theme Mapping (quick reference)

In the native Wix site's theme/site styles:

- Page background: Dark Void `#0C0C0C`; light section containers: Maui Mist `#F0F4F5`; feature containers: Dark Maroon `#390007`.
- Headings: Cormorant Garamond, Maui Mist on dark / Dark Maroon on light.
- Body: Manrope, Maui Mist on dark / Dark Void on light; secondary Shining Knight on dark / `#434444` on light.
- Primary button: Dark Maroon background, Maui Mist text; hover `#4B181F`.
- Secondary button: transparent, Maui Mist border/text on dark.
- Links: Maui Mist underlined on dark; Dark Maroon underlined on light.
- Focus indicator: Maui Mist on dark; Dark Maroon on light.
