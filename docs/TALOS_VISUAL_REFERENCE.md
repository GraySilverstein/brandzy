# Talos Visual Reference (Extracted Authoritative Specification)

**Purpose:** Authoritative read-only visual design reference for overhauling the **Brandzy Wix Headless** application (`wix-app/`) to share Talos's exact visual ecosystem, palette, atmosphere, contour-line WebGL2 shader, typography, surface hierarchy, and interaction language.

**Sources Inspected (Read-Only):**
- Legacy reference CSS & components inside this repository: `src/index.css`, `src/App.css`, `src/components/FluxLines.tsx`, `src/components/FluxLines.css`, `src/components/TalosBackdrop.tsx`, `src/components/AmbientLightField.tsx`, `src/components/TalosHero.tsx`, `src/components/TalosNav.tsx`, `src/components/TalosPricing.css`, `index.html`.
- Wix site check (`GetSiteContext`, read-only): Talos (`7a09bc27-1cdd-466a-9023-85fdce243d3c`) is **Status: Draft** (`Editor Type: Wix Harmony`) — no published external URL exists, so the repository's original `src/` files are the authoritative source of truth. **Talos was not modified.**

---

## 1. Exact Color Palette

| Role | Value | Source Token | Usage |
| --- | --- | --- | --- |
| Page Ground (Obsidian Black) | `#050407` | `--talos-black` / `--pw-black` | Single seamless base for `html`, `body`, sections, and scrims (near-black with faintest warm cast — never grey wash) |
| Dark Surface | `#0b0b0b` | `--pw-dark-surface` | Deep elevated panels |
| Charcoal | `#11100E` | `--talos-charcoal` | Subtle dark base contrast |
| Matte Dark Card | `#0e0e0e` | `.talos-feat-card` / `.talos-connected-app-card` | Feature cards, capability grids |
| Elevated Dark Card | `#1a1a1a` | `--pw-card-dark` | Media / preview wrappers |
| Dynamic Pricing Surface | `#0d0c10` | `.talos-dyn-pricing` | Featured analytical container with faint warm radial top wash |
| Light Surface / Filled Button | `#D5D0C8` | `--talos-surface-light` / `--pw-card-light` | Filled primary pill buttons, selected segmented controls, light contrast pricing cards (never harsh `#fff` buttons) |
| Light Surface Hover | `#DFDAD2` | `--talos-surface-light-hover` | Hover state for `#D5D0C8` buttons |
| Light Card Ink | `#26241F` | `--pw-card-light-ink` | Primary ink on `#D5D0C8` surfaces |
| Light Card Muted Ink | `#4A4741` | `--pw-text-dark-muted` | Secondary ink on `#D5D0C8` surfaces |
| Pure White (Headings / Branding / Flux) | `#ffffff` | `--pw-white` | Reserved for wordmark, headings, and Flux Lines |
| Warm Ivory Accent | `#EDE5D8` | `--talos-ivory` | Warm editorial highlights, subtle borders |
| Warm Bronze Accent | `#987654` | `--talos-brown` | Very restrained radial light glow (`rgba(152, 118, 84, 0.06)`) and subtle semantic accent — never overpowering gold chrome |
| Grey | `#9C9C9C` | `--talos-grey` | Utility neutral |
| Text Muted | `rgba(255, 255, 255, 0.7)` | `--pw-text-muted` | Secondary body copy |
| Text Subtle | `rgba(255, 255, 255, 0.5)` | `--pw-text-subtle` | Eyebrows, metadata, footer headers |
| Positive Accent | `#1f832e` | `--pw-green-accent` | Validated / approved semantic status |

### Glass, Borders & Shadows

| Token | Value | Usage |
| --- | --- | --- |
| `--glass-bg` | `rgba(14, 14, 17, 0.86)` | Primary smoked-glass containers |
| `--glass-bg-soft` | `rgba(17, 18, 22, 0.78)` | Soft secondary panels |
| `--glass-bg-faint` | `rgba(255, 255, 255, 0.03)` | Faint inset fills |
| `--pw-glass-bg` | `rgba(12, 11, 15, 0.78)` | Feature rows & dark-glass cards (Flux Lines read *around*, not harshly through) |
| `--nav-glass-bg` | `rgba(9, 9, 12, 0.78)` | Floating desktop pill nav (`blur(24px)`) |
| `--obsidian-window` | `rgba(10, 10, 13, 0.88)` | Workspace shell / modals |
| `--obsidian-nav` | `rgba(11, 11, 15, 0.72)` | Workspace navigation chrome |
| `--obsidian-panel` | `rgba(14, 14, 18, 0.55)` | Translucent interior workspace panels |
| `--obsidian-inset` | `rgba(5, 5, 8, 0.5)` | Inputs, transcript wells, nested insets |
| `--line` | `rgba(237, 229, 216, 0.14)` | Standard warm hairline divider |
| `--line-strong` | `rgba(237, 229, 216, 0.28)` | Elevated divider / border |
| `--glass-border` | `rgba(255, 255, 255, 0.12)` | Smoked-glass border |
| `--glass-border-strong` | `rgba(255, 255, 255, 0.22)` | Focused / hovered glass border |
| `--glass-highlight` | `inset 0 1px 0 rgba(255, 255, 255, 0.12)` | Top specular hairline |
| `--glass-shadow` | `0 32px 72px rgba(0, 0, 0, 0.6)` | Floating panels & modals |
| `--glass-focus-ring` | `0 0 0 2px rgba(140, 170, 255, 0.55)` | Accessible keyboard focus indicator |

---

## 2. Typography

| Role | Font Family | Weight / Tracking / Size |
| --- | --- | --- |
| Primary Heading / UI | **`Inter`**, `-apple-system`, `BlinkMacSystemFont`, `'Segoe UI'`, `Roboto`, `sans-serif` | Hero `h1`: `clamp(2.8rem, 5.2vw, 54px)`, weight `700`, line-height `1.08`, letter-spacing `-0.032em`, `#ffffff` |
| Body Copy | **`DM Sans`**, `-apple-system`, `BlinkMacSystemFont`, `'Segoe UI'`, `Roboto`, `sans-serif` | Hero desc: `clamp(1.15rem, 1.8vw, 20px)`, weight `300`, line-height `1.5`, `#ffffff`; body `16px`, line-height `1.55–1.65` |
| Editorial / Accent Serif | **`Libre Bodoni`**, `'Bodoni 72'`, `Didot`, `'Times New Roman'`, `serif` | Reserved selectively for editorial / dynamic pricing callout headlines (weight `400`, tracking `-0.01em`), **not** forced onto the hero `h1` |
| Eyebrows | `Inter` (`--font-heading`) | `11px`, weight `700`, uppercase, letter-spacing `0.2em`, `rgba(255, 255, 255, 0.5)` |
| Buttons & Nav Links | `Inter` (`--font-heading`) | `14px`, nav links weight `500` (`opacity: 0.85 → 1`), primary CTA weight `600`, secondary CTA weight `500` |

---

## 3. Flux Lines (WebGL2) Configuration

From `src/components/TalosBackdrop.tsx`:

| Parameter | `landing` Mode | `workspace` Mode | Purpose |
| --- | --- | --- | --- |
| `colors` | `['#ffffff', '#f5f2ec', '#ded9d0']` | `['#ffffff', '#f5f2ec', '#ded9d0']` | Neutral white → warm ivory (prevents violet/blue neon cast over `#050407`) |
| `speed` | `0.4` | `0.14` | Controlled, poised flow (never frantic) |
| `scale` | `1.9` | `1.35` | Fine contour density |
| `turbulence` | `1` | `0.6` | Organic wave distortion |
| `fluidity` | `0.1` | `0.12` | Smooth-min contour blending |
| `rimWidth` | `0.24` | `0.28` | Halo radius multiplier |
| `sharpness` | `2.4` | `2.4` | Tight luminous edge falloff |
| `shimmer` | `0.45` | `0.25` | Travelling brightness variation along filaments |
| `glow` | `0.85` | `0.6` | Restrained luminous gain |
| `lineWidth` | `1.8` | `1.5` | Fine core filament thickness (CSS px) |
| `flowDirection` | `'down'` | `'down'` | Downward vertical contour drift |
| `opacity` | `0.8` | `0.3` | Prominent atmosphere on landing; subtle behind workspace glass |
| `mouseInteraction` | `true` | `true` | Gentle magnetic curve toward cursor |
| `mouseStrength` | `1` (default) | `0.5` | Half-strength in workspace |
| `clickSwirl` | `true` | `false` | Tactile swirl on click only on marketing surfaces |
| `transparent` | `true` | `true` | Composites directly over `#050407` ground |

### Layered Atmosphere Stack
1. **Layer 0 — Ground:** `#050407` seamless `html` / `body`.
2. **Layer 0 — Celestial Ambient Drift (`AmbientLightField`):** Four huge soft radial fields (`170vmax`, `rgba(74,104,182,0.07)`, `rgba(96,78,168,0.055)`, `rgba(150,168,214,0.04)`, `rgba(130,100,196,0.04)`) drifting over `95s–180s` (static under `prefers-reduced-motion`, fallback if WebGL2 unavailable).
3. **Layer 0 — Shared WebGL2 `FluxLines` Canvas:** Single fixed full-viewport renderer (`position: fixed; inset: 0; pointer-events: none; z-index: 0;`), transparent, pauses when hidden/offscreen, static frame under `prefers-reduced-motion`.
4. **Layer 1 — Hero Feathered Pure-Black Scrims:** Two subtle radial dark feathers (`rgba(0,0,0,0.26)` and `0.20` on desktop; `0.55` and `0.30` on `<= 992px`) centered beneath the text columns — **zero boxed cards or opaque rectangles behind hero copy**.

---

## 4. Layout, Navigation, Buttons & Motion

- **Floating Pill Navigation:** Fixed top header (`height: 88px`), brand wordmark left (`Inter`, `22px`, bold, `-0.03em`, `#ffffff`), floating smoked-glass pill right (`rgba(9, 9, 12, 0.78)`, `blur(24px)`, `border: 1px solid rgba(255, 255, 255, 0.14)`, `border-radius: 9999px`, `height: 48px`, `padding: 0 6px 0 24px`, links gap `28px`, primary CTA pill nestled right inside). Scroll-aware auto-hide on downward scroll (`>= 20px`), reveal on upward scroll (`>= 14px`), always visible near top / focused / mobile drawer open.
- **Mobile Drawer (`<= 768px`):** Two-line `#D5D0C8` toggle button opening full-screen `rgba(0, 0, 0, 0.96)` blurred overlay (`blur(28px)`).
- **Hero:** `min-height: 92vh`, `max-width: 1440px`, `padding: 128px 40px 160px`, 2-column grid `1.2fr 1fr`, `gap: 48px`, `align-items: start`. Headline left, description + pill buttons right.
- **Primary Button:** `#D5D0C8` fill, `#050407` text, `border-radius: 9999px`, `height: 38px` (nav) / `48px` (hero), `font-family: Inter`, weight `600`, hover `#DFDAD2` + `translateY(-2px)` + `0 6px 20px rgba(255,255,255,0.14)` + arrow slides `+3px` right.
- **Secondary Button:** `rgba(5, 5, 8, 0.55)`, `blur(12px)`, `1px solid rgba(255, 255, 255, 0.28)`, `#ffffff` text, `border-radius: 9999px`, `height: 48px`, hover border `rgba(255,255,255,0.6)` + `translateY(-2px)`.
- **Cards:** Matte `#0e0e0e` or smoked glass `rgba(12, 11, 15, 0.78)`, `1px solid rgba(255, 255, 255, 0.08–0.13)`, `border-radius: 16px`, hover `translateY(-4px)` + border `rgba(255, 255, 255, 0.2)` + `0 20px 40px rgba(0,0,0,0.6)`.
- **Light Contrast Pricing Card:** `#D5D0C8` surface with `#26241F` ink and `#4A4741` muted ink to echo Talos's alternating stone/obsidian card cadence.
- **Motion Curves:** `cubic-bezier(0.16, 1, 0.3, 1)` for reveals (`0.75s`), nav (`0.26s`), cards (`0.35s`), and buttons (`0.24s`). Scroll reveals stagger at `0.08s` increments. Full `prefers-reduced-motion` support freezes all transitions/animations and keeps content visible at `opacity: 1`.

---

## 5. Key Differences Fixed in Brandzy

| Area | Previous Brandzy (`wix-app`) | New Talos-Aligned Brandzy (`wix-app`) |
| --- | --- | --- |
| Background | 3 blurred colored orbs (bronze/blue/violet) | Shared WebGL2 **FluxLines** (`#ffffff`, `#f5f2ec`, `#ded9d0`) + subtle celestial `AmbientLightField` |
| Hero typography | `Libre Bodoni` serif + `Manrope` | **`Inter`** bold tight-tracked (`-0.032em`) white `h1` + **`DM Sans`** `300` editorial copy (`Libre Bodoni` reserved for accent callouts) |
| Navigation | Wide boxed header with emoji `✦` mark | Clean **`Brandzy`** wordmark left + floating smoked-glass pill nav right with scroll-aware hide/reveal + mobile overlay drawer |
| Primary CTA | `#EDE5D8` button with heavy bronze theme | Authentic muted warm stone **`#D5D0C8`** pill button (hover `#DFDAD2`) with sliding arrow |
| Hero layout | Compact with eyebrow + boxed 3-col strip inside hero | Airy `92vh` 2-col editorial hero over live Flux Lines with feathered black scrims (no boxed card inside hero); value propositions moved cleanly into their own refined band |
| Accents | Heavy `#C6A47E` gold everywhere | Restrained monochrome ivory/white hairlines, subtle `#987654` bronze glow, stone `#D5D0C8` focal surfaces |
