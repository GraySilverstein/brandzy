# Brandzy Flux Lines Implementation (Official React Bits `FluxLines-TS-TW`)

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (`main` untouched at `60e72ab`)  
**PR #1 (open, unmerged):** https://github.com/GraySilverstein/brandzy/pull/1  
**Target Wix Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Deployment ID:** `5befa25d-bace-41a3-81ca-07e864bfc3d8`  
**Code Store Revision:** `42bfc6cfa3acde2c57fec8465ee3687724aced28`

---

## 1. Official React Bits Source Inspected

- **Component page:** https://www.reactbits.dev/backgrounds/flux-lines
- **Official registry manifest:** https://www.reactbits.dev/r/FluxLines-TS-TW.json
- **Official install command:** `npx shadcn@latest add @react-bits/FluxLines-TS-TW`
- **Dependencies:** **None** (`dependencies: []`) — pure React + WebGL2 + native DOM/Observer APIs.
- **Files returned by registry:** `FluxLines/FluxLines.tsx` (17,918 bytes, Tailwind utility classes, zero external CSS required).
- **Method:** Retrieved the complete registry JSON directly from `reactbits.dev/r/FluxLines-TS-TW.json` (so no shadcn CLI scaffold altered our Astro 7 + Wix project structure) and diffed line-by-line against Brandzy's previous component. Also observed the live React Bits preview (5s stationary motion, pointer magnetism, click swirl, Code tab in TypeScript + Tailwind, and 26-prop table).

---

## 2. Root Cause: Why the Previous Version Looked Static & Purple-Tinted

1. **Preset mismatch vs official React Bits defaults:**
   - Brandzy previously used `shimmer: 0.45` (vs official **`1.5`** — **70% less travelling stroke breakup**, turning flickering luminous arcs into rigid closed topographic loops).
   - Brandzy used `lineWidth: 1.8` (vs official **`1`** — nearly **2× thicker** flat outlines).
   - Brandzy used `glow: 0.85` (vs official **`2`** — **57% dimmer**, suppressing travelling hotspots).
   - Brandzy used `speed: 0.4` landing / **`0.14`** workspace (vs official **`0.5`** landing / **`0.35`** workspace).
   - Brandzy used `scale: 1.9` (vs official **`1.6`**), `rimWidth: 0.24` (vs **`0.2`**), `sharpness: 2.4` (vs **`2.5`**).
2. **Non-black purple-cast background:**
   - `--bz-black`, `html`, `body`, `theme-color`, and `FluxLines`'s `uBackground` fallback used **`#050407`** (`rgb(5, 4, 7)` — faint plum/violet undertone).
   - `effects.css` rendered 4 huge colored radial glows (`rgba(74, 104, 182, 0.065)` blue, `rgba(96, 78, 168, 0.045)` purple/violet, `rgba(150, 168, 214, 0.035)` blue-grey, `rgba(152, 118, 84, 0.035)` bronze) behind the Flux Lines.

---

## 3. How the Official Rendering & Interaction Lifecycle Works

- **WebGL2 (`#version 300 es`) Fullscreen Triangle:** Renders `[-1, -1, 3, -1, -1, 3]` evaluating two domain-warped double-bilinear value-noise layers (`vn`, `dbn`) merged via smooth-min (`smin(..., max(uFluidity, 0.001))`).
- **Screen-space contour extraction:** Computes gradient magnitude `length(vec2(dFdx(field), dFdy(field)))` around `abs(field - 0.4)` for crisp resolution-independent filament cores, then subtracts travelling noise `shimmer` (`1.5`) so contours break cleanly into living magnetic arcs.
- **Continuous animation:** On every `requestAnimationFrame(frame)`, `dt` is clamped to `[0.0005, 0.05]s`, `time += dt * motion` (`motion = s.paused || reduce ? 0 : 1`), and `uTime` advects both warp layers (`spd = 200.0 * uSpeed`) parallel and perpendicular to `uFlow`. Because `motion > 0`, `busy` stays `true` continuously while visible and unpaused.
- **Pointer magnetism:** Global `pointermove` listeners map coordinates relative to the container (`y` inverted for GL coordinates), smoothly damped via `1 - exp(-dt / mouseDampening)` (`0.15s`), curling and brightening contours within `mouseRadius` (`0.35`).
- **Click swirl:** `pointerdown` resets `swirl.age = 0` at click coordinates; twist decays along `1.9 * min(1, age / 0.23) * exp(-max(0, age - 0.23) * 1.1)` with expanding reach `canvas.height * 0.22 * (1 + age * 0.5)`, naturally dissipating over ~1–2s and stopping at `age >= 6`.
- **Intro reveal:** Smoothstepped over `1.8s` on mount (skipped immediately under `prefers-reduced-motion`).
- **Performance & safety guards:** `pointer-events-none` on wrapper and canvas (never intercepts UI interactions), `ResizeObserver` sizing, `IntersectionObserver` (`threshold: 0`) + `visibilitychange` pausing when offscreen or hidden, mobile DPR cap (`<= 1.5` below `768px`, `<= 2` desktop), `data-flux-webgl="active|fallback"`, `data-flux-motion="running|paused|reduced"`, live `prefers-reduced-motion` listener, and WebGL resource cleanup on unmount.

---

## 4. Exact Brandzy Configuration (`flux-lines-config.ts`)

| Property | `landing` Mode | `workspace` Mode | Source |
| --- | --- | --- | --- |
| `colors` | `['#FFFFFF', '#F5F2EC', '#DED9D0']` | `['#FFFFFF', '#F5F2EC', '#DED9D0']` | Brandzy neutral palette |
| `backgroundColor` | `'#000000'` | `'#000000'` | Pure black (`rgb(0, 0, 0)`) |
| `speed` | `0.5` | `0.35` | Official default / calm workspace |
| `scale` | `1.6` | `1.6` | Official React Bits default |
| `turbulence` | `1` | `0.9` | Official default |
| `fluidity` | `0.1` | `0.1` | Official default |
| `rimWidth` | `0.2` | `0.2` | Official default |
| `sharpness` | `2.5` | `2.5` | Official default |
| `shimmer` | `1.5` | `1.35` | Key fix (was `0.45` / `0.25`) |
| `glow` | `2` | `1.5` | Official default / softer workspace |
| `lineWidth` | `1` | `1` | Razor-fine core (was `1.8` / `1.5`) |
| `flowDirection` | `'down'` | `'down'` | Official default |
| `opacity` | `0.92` | `0.38` | Clear over pure black / subtle under glass |
| `mouseInteraction` | `true` | `true` | Magnetic curl & reveal |
| `mouseStrength` | `1` | `0.65` | Official default / subdued workspace |
| `mouseRadius` | `0.35` | `0.35` | Official default |
| `mouseDampening` | `0.15` | `0.15` | Official default |
| `clickSwirl` | `true` | `false` | Swirl on public pages only |
| `paused` | `false` | `false` | Always continuously running |

---

## 5. Pure `#000000` Background Changes

- Replaced `#050407` with exact `#000000` across `tokens.css`, `global.css`, `SiteLayout.astro` (`theme-color`, `body`), `BrandzyBackdrop.tsx`, `FluxLines.tsx` (`uBackground` fallback `[0, 0, 0]`), `index.astro`, `PlansView.tsx`, `LoginForm.tsx`, `AccountView.tsx`, `MemberMenu.tsx`, and `RegionalPricingSwitch.tsx`.
- Removed `.bz-ambient` entirely from `SiteLayout.astro` and `effects.css` (zero blue, violet, purple, or bronze ambient radial glows).
- Converted all glass/panel/focus tokens to pure neutral greys/white (`rgba(10,10,10,...)`, `rgba(12,12,12,...)`, `#0a0a0a`, `#141414`, white focus ring).

---

## 6. Verification Results

- **Static / Tests / Build / Security:**
  - `npx tsc --noEmit` → **PASS (0 errors)**
  - `npm test` (Vitest) → **5 test files / 47 tests passed (0 failed)**
  - `rg -i talos src tests astro.config.mjs` → **PASS (0 matches)**
  - `rg -n "(#050407|74,\s*104,\s*182|96,\s*78,\s*168|bz-ambient)" src` → **PASS (0 matches)**
  - `node scripts/scan-secrets.mjs` → **PASS**
  - `npx astro build` → **PASS** (`8.12s`)
- **Live Browser Verification (`https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com`):**
  - **Pure black:** Live stylesheet defines `--bz-black:#000` on `html` & `body`; inline wrapper `background-color: rgb(0, 0, 0);`; `.bz-ambient` count = `0` on `/`, `/plans`, `/features`. Visually verified pure `#000000` with zero purple/blue/grey undertone. *(Note: `page.evaluate` / `getComputedStyle` is not exposed inside the sandboxed browser subagent, so exact rule verification was performed via loaded CSS + inline DOM + visual inspection.)*
  - **Runtime flags:** `data-flux-webgl="active"` and `data-flux-motion="running"` confirmed on `/`, `/plans`, `/features`, and `390×844` mobile.
  - **10-second stationary motion test (`t=0s`, `+5017ms`, `+10017ms` without moving mouse):** Verified distinct contour positions, splitting arcs, moving S-ribbons, and forming/dissipating ovals — **continuous ambient movement confirmed**.
  - **Cursor magnetism & click swirls:** Slow move, rapid diagonal sweep, and 3 open-area clicks confirmed immediate curled bright vortices that dissipated naturally after `~2.2s`; edge-parked cursor confirmed ambient motion continued uninterrupted.
  - **Scroll, secondary routes & mobile (`390×844`):** Zero horizontal overflow (`1434<=1440`, `384<=390`), zero uncaught JS errors (only expected logged-out `403` on `/members/v1/members/my`).
