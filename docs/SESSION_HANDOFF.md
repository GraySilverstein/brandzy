> **Historical Archive Note:** This is a preserved snapshot from the upstream Talos repository (`2026-10-28`) prior to Brandzy's independence. Brandzy's canonical repository is `https://github.com/GraySilverstein/brandzy`.

# Talos Session Handoff — Auth Hardening + Privacy Coverage

Date: 2026-10-28 (UTC). Prior work on record: backend audit fixes, Shopify webhook pipeline, Razorpay webhook lifecycle, NL campaign planning + voice honesty (see `docs/backend-audit.md` §§13–15).

## Current verified state

- Full suite: **25 files / 229 tests pass** (`npm test`, isolated `data/talos.test.db`).
- Server typecheck: **0 errors** (`npx tsc -p server/tsconfig.json`). Root typecheck: **0 errors**.
- Production build: **succeeds** (exit 0). Initial JS 1,703 kB / 458 kB gzip (unchanged).
- Fresh-database migration: 8/8, **48 tables** (no new migration this pass).
- Development data intact: `data/talos.db` at migrations [1–8] holds 1 org / 1 user / 1 order / 1 txn / 1 sub (backup taken as `data/talos.db.pre-phase3-backup-*` before 007/008 applied on boot).
- Running locally: backend `http://localhost:4000` (`/api/health` 200), frontend `http://127.0.0.1:5173` (200). Login with bad credentials → 401 `INVALID_CREDENTIALS` (no enumeration).
- GitHub: `https://github.com/GraySilverstein/talos.git`, branch `main`. Baseline commit `efd3654` pushed (verified `main -> main`).

## What was built (this pass)

1. **Auth rate limiting** — `server/src/middleware/rate-limit.ts` (fixed-window, per-IP + per-account SHA-256 buckets, dynamic limit resolution, 429 + `Retry-After`/`retryAfterSeconds`, `resetRateLimiters` for tests). Wired into `POST /api/auth/login` (IP + account) and `POST /api/auth/register` (IP). `trust proxy` stays off so `req.ip` is the socket address. Per-process memory — documented multi-replica limitation. New config: `SESSION_MAX_AGE_DAYS`, `AUTH_LOGIN_*`, `AUTH_REGISTER_*` (in `.env.example`, `config.ts`; generous test-env values in `vite.config.ts` so the suite's many throwaway registrations don't trip the limiter).
2. **Session lifecycle** — `POST /api/auth/rotate` (atomic old-delete/new-insert; Firebase `fb_*` rejected); absolute lifetime enforced in middleware + issuance; expired rows pruned on login/register. No lockout by design (account buckets throttle, never lock).
3. **Privacy export** — campaigns, `campaign_plan_versions`, strategies, facts, evidence, intelligence traces + results, opportunities + actions, org-scoped `commerce_orders`, billing metadata (no signatures), redacted integrations, own audit logs, `metadata` (truncation, omitted, retention exceptions). 500-row caps. Never exports `password_hash`, session/token material, `access_token_encrypted`, `gateway_signature`.
4. **Privacy erasure** — subject-or-owner/admin only; idempotent (`idempotent: true` on repeat); sole-member orgs get full operational deletion in one transaction; shared orgs retain + report; financial/audit/security rows always retained minimized; Firestore via `FirestoreService.deleteTenantData` (best-effort; failure → retryable `privacy_external_erasure` job + DSR `in_review`, never claimed complete).
5. **Docs** — `docs/privacy-retention.md` (per-category schedule, engineering draft with legal-approval flags); audit §§14–16, architecture §§11–13 + config/verification tables, data-model sessions lifecycle, this handoff.

## Files changed

- New: `server/src/middleware/rate-limit.ts`, `server/tests/auth-hardening.test.ts`, `server/tests/privacy-coverage.test.ts`, `docs/privacy-retention.md`.
- Edited: `server/src/routes/auth.routes.ts` (limiters + `/rotate`), `server/src/services/auth.service.ts` (prune, `rotateSession`, parameterized expiry), `server/src/services/privacy.service.ts` (export/erasure), `server/src/services/firestore.service.ts` (`deleteTenantData`), `server/src/config.ts` (new vars), `vite.config.ts` (test-env limits), `.env.example`, `docs/{backend-audit,backend-architecture,data-model}.md`, `docs/SESSION_HANDOFF.md`.

## Commands run (all green)

- `npm test` → 25 files / **229 passed**.
- `npx tsc -p server/tsconfig.json` → 0 errors; root `tsc --noEmit` → 0 errors.
- `npm run build` → exit 0.
- Fresh-DB apply-all-migrations script → 48 tables. Dev-DB read-only check → migrations 1–8, 1/1/1/1/1.
- Smoke: `/api/health` 200, frontend 200, bad-login 401 `INVALID_CREDENTIALS`.
- `git push -u origin main` → `main -> main` (baseline; milestone commits below to be pushed).

## Blockers / unverified (do not claim)

- No live Razorpay/Stripe/Shopify/Firebase credentials: sandbox checkout + fixture webhooks only; real deliveries, catalogue reads, token verification unverified.
- No speech-provider key (voice sample-only, labeled); no publishing integrations.
- Statutory retention periods in `docs/privacy-retention.md` need owner/legal approval — engineering draft, not compliance.
- Per-process rate limiting needs a shared store before any multi-replica deployment.

## This pass: usability + glass (verified, uncommitted at handoff time)

- Wizard: `STEP n OF 5` computed header, Back on all steps > 1, scroll-to-top per step, gated Next, payment guards, `localStorage` progress (steps 1–3 only, cleared on completion). New `src/lib/onboarding-steps.ts` + `src/lib/body-scroll-lock.ts`.
- Glass: `--glass-*` tokens in `src/index.css`, applied to modal card, onboarding footer, legal window/titlebar; text never blurred; reduced-motion respected.
- Tests: 26 files / 245 pass; both typechecks 0; build green. Live walkthrough: signup → 5 steps → workspace; Trust Center scroll/spy/bottom at desktop + 390px; Escape restores scroll (`screenshots/glass_trust_center_verification.png`).
- Dev DB: browser-test account removed; baseline org intact (an owner-created account from the same day was left untouched).

## This pass: the Helix Experience (scroll-driven cinematic landing)

- `src/components/Talos3DScene.tsx`: the fixed full-viewport WebGL canvas now
  maps normalized document scroll progress through six keyframed stages
  (Emergence 0 → Unfolding 0.24 → Intelligence 0.40 → Branching 0.56 →
  Convergence 0.76 → Unity 0.94) with smoothstep interpolation — one
  continuous, reversible journey, no per-stage timers, native scroll preserved.
  Same twister GLB reused for two echo strands (shared geometry/material,
  hidden when merged); travelling champagne-gold light peaks at Intelligence;
  warm-key intensity, camera distance and viewport-fraction anchoring vary per
  stage; opaque `#000000` scene background retained (regression lesson from
  4d00798). WebGL failure and `prefers-reduced-motion` both fall back to a
  static composed Emergence pose; section reveals already existed via
  `useScrollReveal` and are unchanged.
- New pure module `src/lib/helix-stages.ts` (knots/keys/`poseAt`/`resolveProgress`)
  so the timeline is unit-tested; new `server/tests/helix-stages.test.ts`
  (11 cases: knot validity, exact poses at knots, clamping, analytic
  continuity bound over 400 samples, monotonic rotY, strand merge/separate
  stages, travel window, hero origin + finale recede, reduced-motion policy).
- Verified live (dev server, HMR): hero at 1366×768 / 1280×720 / 1024×768
  (fresh reload) / 390×760 mobile; scrolled sections at ~0.06/0.28/0.33/0.56/
  0.80/0.99 progress with readable text and anchored CTAs (screenshots
  `helix_stage*.png`, `helix_hero_*.png`), no horizontal overflow anywhere,
  console free of new errors (only Vite HMR noise + the known
  TalosLegalWindows setState warning from an earlier pass).
- LIMITATION — the preview browser forces `prefers-reduced-motion: reduce`,
  so live screenshots show the static composed Emergence pose behind each
  section (which itself verifies layout, readability and fallback behavior).
  The scroll-driven interpolation (poses per stage, echo separation, travel
  light) is verified by the 11 unit tests (exact knot poses, analytic
  continuity over 400 samples, monotonic rotY, clamp/reduced-motion policy)
  plus typechecks — but full-motion stage transitions were NOT visually
  observed in this environment. Re-verify visually in a normal browser
  before calling the cinematic journey done.
- Suite: **27 files / 259 tests pass**; server + root typechecks 0 errors;
  production build exit 0. No migrations, no backend changes, no new deps.

## P0 recovery: broken hero fixed (2026-10-28, uncommitted at handoff time)

- Root causes: (1) the helix journey's hero pose (`fx 0.58`, scale 0.78)
  centred a large twister over both hero text columns; (2) the wave plane's
  lit silhouette rendered as a large visible rectangle behind the hero.
- Fix: hero pose re-anchored upper-right (`fx 0.72`, `fy 0.28`, scale 0.5);
  wave mesh unmounted from the scene (pure black void, matching the
  reference); scroll-driven travel parked via `HELIX_JOURNEY_ENABLED = false`
  in `src/lib/helix-stages.ts` (idle breathing kept; journey data + tests
  intact for later re-enable). Tests updated (hero origin 0.72, parking
  policy; unity scale 0.45 keeps the finale-recede invariant).
- Verified live after full reload: 1366×768 / 1280×720 / 1024×768 /
  390×760 heroes (`screenshots/p0_hero_*.png`), footer with static helix,
  no overflow anywhere, console clean. Suite 27 files / 260 tests pass;
  both typechecks 0 errors; build green. No backend/migration changes.

## Structural restoration: helix journey reverted (2026-10-28)

- The scroll-driven helix journey (a7ab792) and its P0 re-anchoring (51029ea)
  drifted the hero away from the last working composition: oversized/isolated
  visual, awkward split, excessive empty space. `TalosHero`/`TalosNav`/hero CSS
  were never modified since baseline — the drift was entirely the scene file.
- Restored the actual previous implementation: `src/components/Talos3DScene.tsx`
  checked out from 4d00798 (twister at 2.8/scale 0.9, opaque black scene,
  original idle+scroll motion); deleted the now-unused `src/lib/helix-stages.ts`
  and `server/tests/helix-stages.test.ts`. No other files touched — glass/scroll
  repairs, auth hardening, privacy coverage, ambient-in-workspace all preserved.
- Verified live after reload: 1366×768 / 1280×720 / 1024×768 / 390×760 heroes
  (`screenshots/restore_hero_*.png` + `restore_current_hero.png` pre-fix),
  no overflow anywhere, console clean. Suite 26 files / 248 tests pass;
  both typechecks 0 errors; build green.

## Signature animation system (2026-10-28, verified below)

- **Phase 1 (stabilize, measured):** pixel analysis of the restored hero
  (`scripts/measure-hero.cjs`, deleted after use): corners pure black,
  zero sustained vertical edges (no rectangle), helix contained at ~3.7%
  bright coverage. No fix needed — restoration holds.
- **Phase 2 (conservative journey):** new `src/lib/helix-stages.ts`
  (world-unit keys around the verified anchor x2.8/y0.1/scale0.9, never left
  of x1.2, never above scale 1.0, no echo clones, travel light only at
  Intelligence) + pose application in `Talos3DScene.tsx` (opaque bg kept,
  wave untouched, camera easing, 88%-width cap for narrow screens).
  Reduced motion keeps user-driven scroll mapping, stills idle/mouse/travel.
  New `server/tests/helix-stages.test.ts` (12 cases: hero-exact pose,
  continuity, monotonic rotY, right-side containment, finale recede, policy).
- **Phase 3 (ambient):** `AmbientLightField` mounted in both App branches;
  pixel-verified zero landing change (corners still pure black, layer is
  fixed/z-0/pointer-events-none behind the opaque canvas).
- **Phase 4/5 (audit, no changes needed):** reveals are opacity/transform-only,
  unobserve after reveal, forced-visible under reduced motion; button/card
  transitions all 0.2–0.35s with hover lifts already in place.
- Verified live: hero p=0 identical to verified composition; stages 3/4/5/6
  + reverse-scroll-to-hero at 1366×768; heroes at 1280×720, 1024×768,
  390×760 mobile; no overflow anywhere; console clean (Vite HMR noise only).
  Suite 27 files / 260 tests pass; both typechecks 0; build green.

## Next task

1. Automate Shopify webhook subscription registration + outbound writes for governed actions.
2. Wire publish-time integration + consent + entitlement checks at campaign execution.

---

# Talos Session Handoff — Obsidian Glass + Ambient Light Field

Date: 2026-10-28 (UTC). Continue from GitHub `main` @ `b13b7ab` (verified `083e491..b13b7ab main -> main`).

## Current verified state

- Full suite: **26 files / 248 tests pass** (`npm test`, isolated DB).
- Server typecheck: **0 errors**; root typecheck: **0 errors**; production build: **exit 0**.
- Bundle deltas: CSS only — `index.css` 75.32 kB (+0.4), `TalosProductExplorer.css` 55.02 kB (+0.3); **JS bundles byte-identical** (`index` 1,708.00 kB / 459.76 kB gzip; explorer 116.21 kB).
- Live walkthrough (browser): signup → wizard steps 1/5→5/5 → server-side test payment → workspace; workspace window computed `rgba(10,10,13,0.88)` + `blur(22px) saturate(1.35)`; Trust Center scroll-spy to bottom + Escape restores scroll; AmbientLightField verified behind both branches (`pointer-events:none`, z 0, 4 fields, `animation:none` under the host's forced `prefers-reduced-motion`).
- Working tree clean; no new migration; no backend changes.

## What was built (this pass)

1. **Tokens** — `src/index.css`: `--obsidian-window/nav/panel/inset` + `--glass-blur-faint` now define a coordinated surface hierarchy on top of the earlier `--glass-*` set; `@supports not backdrop-filter` fallback block deepens surfaces to opaque `#101013`/`#0a0a0c`.
2. **Ambient layer** — new `src/components/AmbientLightField.tsx` (4 fixed fields, pure CSS keyframe transforms, 95–180s loops, radial fades to transparent, aria-hidden + `pointer-events:none`, mobile intensity/period scaled, static under reduced motion). Mounted in `App.tsx` only in the workspace branch; the landing branch keeps its own opaque 3D scene.
   **P0 regression found post-handoff:** setting `scene.background = null` exposed the wave model's full-viewport silhouette over the ambient field, reading as a giant opaque black rectangle with an oversized torus. Fixed by restoring `scene.background = new THREE.Color('#000000')` and removing the landing-branch ambient mount (the workspace ambient layer was verified working and is untouched). Landing verified in live browser at 1366×768 and 390×760 (matches `peach_01_hero.png` composition; scroll to bottom, no horizontal overflow, no new console errors).
3. **Workspace windows** — `TalosProductExplorer.css`: container/chrome/horizontal-nav/sidebar/stage converted to staged translucent glass; 20+ opaque card slabs (`#080808…#101010`) replaced with consistent rgba-white tints or tokens (hover states preserved as tints); dashboard/detail-modal/inputs/copy boxes on tokens; only the chart bar-badge kept solid black (chart label).
4. **Modal + legal windows** — already glass from the previous pass; unchanged.
5. **Tests** — `wizard-navigation.test.ts` +4 source invariants (obsidian tokens used, not redefined; container backdrop-filter; ambient layer pointer-events/z-index/reduced-motion; exactly fields a–d).

## Files changed (this pass)

- New: `src/components/AmbientLightField.tsx`, `screenshots/ambient_*.png` (8 verification shots).
- Edited: `src/index.css` (tokens + ambient CSS), `src/App.tsx` (mount ×2), `src/components/Talos3DScene.tsx` (transparent scene bg), `src/components/TalosProductExplorer.css` (surface conversion), `server/tests/wizard-navigation.test.ts` (invariants).

## Blockers / notes

- The preview browser reports `prefers-reduced-motion: reduce`, so live drift animation could not be observed directly; the static composition and the `animation: none` rule were verified live, and the animated keyframes are pinned by source-invariant tests.
- Ambience is intentionally near-imperceptible by design (peak ~7% alpha fields) — do not brighten per-surface glows instead.
- Same standing blockers as below (no live gateway/Shopify/Firebase credentials; per-process rate limiting).
