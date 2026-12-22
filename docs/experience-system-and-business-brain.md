# Experience System & Business Brain

Two foundations delivered together: one interaction language for every focused
task, and one shared intelligence layer that answers from the records Brandzy
already holds. Neither replaces an existing service. The window system replaces
duplicated modal markup; the Brain reads Discovery, governance, objectives,
entitlements and business context through their existing services.

---

## 1. Brandzy Floating Window System

### Files

| File | Role |
| :--- | :--- |
| `src/components/window/talos-window-stack.ts` | Layering, Escape ownership, focus restoration, scroll-lock accounting, focus traversal. Plain TypeScript, no DOM at module scope. |
| `src/components/window/TalosWindow.tsx` | `TalosWindowProvider`, `TalosFloatingWindow`, `TalosWindowHeader`, `TalosWindowContent`, `TalosWindowFooter`, `TalosWindowBackdrop`, `TalosWindowNote`, `TalosWindowState`, `TalosConfirmWindow`. |
| `src/components/window/TalosWindow.css` | Surfaces, backdrop, motion, responsive rules, reduced-motion overrides. |
| `src/components/window/TalosAuthWindow.tsx` | Signup, sign-in and recovery panes. Presentation only. |
| `src/components/window/TalosLanguageWindow.tsx` | Multi-language selection with separate conversation, voice and report preferences. |
| `src/components/window/TalosBrainWindow.tsx` | Conversational Business Brain over `/api/brain/*`. |

`<TalosWindowProvider>` wraps the application once in `src/App.tsx`. A window
rendered outside it throws rather than silently losing Escape and focus
behaviour.

### Composition, not configuration

A window is a set of slots. Variants are expressed as a `size` and explicit
children, not as booleans:

```tsx
<TalosFloatingWindow
  title="Record the starting value"
  description="Brandzy will not estimate it."
  eyebrow="Objective"
  size="compact"            // compact | standard | wide | conversation
  depth="popover"           // base | raised | popover
  blocking                  // dims and traps focus; false for anchored surfaces
  dismissible
  onClose={close}
>
  <TalosWindowContent scrollable>…</TalosWindowContent>
  <TalosWindowFooter layout="split">…</TalosWindowFooter>
</TalosFloatingWindow>
```

| Variant | Intended use |
| :--- | :--- |
| `compact` | Single-field recording, confirmations, recovery. |
| `standard` | Signup, sign-in, focused forms. |
| `wide` | Language selection and other multi-column choices. |
| `conversation` | Business onboarding and the Brain thread. |
| `depth="popover"` | A nested dialog above the window that owns it (`TalosConfirmWindow`). |

### Layering contract

Defined once in CSS and in `TalosWindowStack`:

```
page background            auto
Flux Lines / ambient       0
backdrop dim + blur        window base − 1
radial ambient depth       inside the backdrop
floating window            window base + n × 10
nested popover             parent + 5
```

The backdrop is always strictly below every window, and the radial depth effect
is drawn inside the backdrop rather than as a separate glowing layer. There is no
new purple, gold or copper accent; surfaces are obsidian, type is ivory, borders
are restrained.

### Accessibility and interaction

- `role="dialog"`, `aria-modal` for blocking windows, `aria-labelledby` always,
  `aria-describedby` when a description exists.
- Escape is handled by the provider and resolves to the **topmost** window only,
  so one press dismisses one layer.
- Tab and Shift+Tab wrap inside the blocking window; focus that has escaped is
  pulled back to the first control.
- Focus moves to the first control on open and returns to the element that had it
  once the last blocking window closes. When a nested popover closes while its
  parent window is still open, focus returns to the control inside the parent
  that opened it ("Languages: HI"), not to `<body>`.
- Body scroll is reference-counted: a nested window closing cannot unlock the
  page under its still-open parent.
- Reduced motion removes entrance/exit transforms and CSS transitions.
- Backdrop clicks dismiss only when the window is dismissible; `aria-hidden`
  marks it as decoration, never as content.

### Motion

Entrance is a 0.24s opacity, 14px rise and 0.985 scale with a single easing
curve; exit is shorter. No bounce, no parallax, no animated borders, no layout
shift.

### Flux Lines

`src/components/FluxLines.tsx` and its CSS are untouched. The window layer sits
above the existing background rather than replacing or duplicating it.

---

## 2. Authentication on the window system

`TalosModal` keeps every handler, validation rule and API call. Only the
presentation moved:

- `signup`, `login` and `forgot_password` render `TalosAuthWindow`.
- The duplicated inline auth markup was removed, so there is one auth surface.
- Password visibility lives in the window's password field; the legacy
  `showPassword` state was deleted with the markup that used it.
- Legal links still call the existing legal overlay handler.

Recovery is deliberately neutral about account existence:

- Delivered: "If an account exists for that address, recovery instructions are on
  the way."
- No email provider configured: "If an account exists for that address, a reset
  link will be sent once email delivery is configured for this deployment."
- Failure: "We could not start recovery just now." Server detail is not echoed.

That second sentence is a correction. The native branch of `sendPasswordReset`
used to resolve after a 400 ms timer and never call the server, while the window
still claimed instructions were on the way — so no token was minted, no audit row
was written and nothing could ever arrive. It now posts to
`/api/auth/forgot-password`, which mints the single-use token and writes the audit
row. The endpoint returns `deliveryConfigured`, a platform capability that is
identical for known and unknown addresses, so the copy can be truthful without
becoming an account-enumeration oracle.
`server/tests/email-and-reset.test.ts` asserts the same body for a known and an
absent address, `deliveryConfigured: false` without an email provider, and that a
reset token really exists after a request.

No other auth backend behaviour changed; CSRF, session cookies, signup
restrictions and account creation are untouched.

---

## 3. Language selection

`server/src/brain/languages.ts` is the registry: 13 Indian languages plus English
and an explicit Other — 15 entries — each with native name, script and `rtl`.
`verified` is true only for English because only English deterministic copy is
tested in this build. The window states that limitation instead of implying equal
fluency.

Preferences are stored per user in `user_language_preferences` (migration 032):

- every language the owner is comfortable in,
- conversation language (must be one of the selected languages),
- optional voice language,
- report language,
- mixed-language input allowed unless opted out.

The table is user-scoped, not organization-scoped, so Marketing-only customers
get the same setting. Switching language later changes `language` on the next
turn without clearing context: turns are append-only and question identity is
stored by id (migration 033), not matched by prose.

---

## 4. Business Brain

### What it is

A read/write layer over services that already own their data:

| Brain reads | From |
| :--- | :--- |
| Assessment history, latest report, trend | `DiscoveryService` / `discovery_reports` |
| Canonical context, conflicts, unknowns | `canonical-context.service` |
| Objectives, baselines, progress | Discovery objectives and progress history |
| Verified sources and citations | Regulatory library and governance evidence services |
| Plan and entitlements | Regional entitlements service |
| Language preferences | `user_language_preferences` |

It is not a second AI backend and not a chatbot product. `server/src/brain/` adds
context assembly (`context.service.ts`), conversation (`conversation.service.ts`)
and preferences (`languages.ts`). `server/src/routes/brain.routes.ts` exposes it
behind `authenticateUser` and `enforceTenantBoundary()`.

| Route | Purpose |
| :--- | :--- |
| `GET /api/brain/languages` | Public catalogue for the language window. |
| `GET /api/brain/languages/preferences` | Signed-in preferences. |
| `PUT /api/brain/languages/preferences` | Save preferences (validated). |
| `GET /api/brain/context` | Business picture with evidence classes and unknowns. |
| `POST /api/brain/chat` | One turn: answer, next question, suggested actions. |
| `GET /api/brain/turns` | Append-only conversation history. |
| `POST /api/brain/facts` | Record an owner statement or a labelled hypothesis. |
| `DELETE /api/brain/facts/:key` | Supersede a fact (history retained). |
| `GET /api/brain/known-facts` | Active facts for the workspace. |

### Evidence classification

Every fact carries `evidence_class` with a database `CHECK` constraint:

| Class | Meaning | Never presented as |
| :--- | :--- | :--- |
| `business_provided` | The owner stated it. | Independently verified. |
| `connected_data` | Retrieved from an authorized integration. | Available when the connection is revoked. |
| `verified_external` | Established by an independent source. | A Brandzy opinion. |
| `ai_hypothesis` | Interpretation, estimate or prediction. | A fact. |
| `unknown` | Brandzy cannot currently establish it. | An assumption in use. |

`confidence` is separate: `stated`, `measured`, `inferred`, `unknown`.

### Memory rules

- Facts are append-only. A correction inserts a superseding row and stamps
  `superseded_by`/`superseded_at`; nothing is deleted.
- A hypothesis never overwrites an owner statement. When they disagree, both
  remain active and the Brain reports a conflict rather than picking a winner.
- Two records that disagree surface in `context.conflicts` with both values and
  their provenance.
- A missing answer is not a negative answer: "not provided" is `unknown`, not
  "no website", "no inventory" or "zero revenue".
- No baseline is ever invented. If no measured baseline exists, the Brain asks
  for it and writes only what the owner confirms.

### Conversational orchestration

Per turn:

1. Intent is classified locally (`detectIntent`).
2. Context is assembled from existing services for the tenant.
3. A deterministic answer is composed from stored evidence.
4. At most one next question is selected, from unanswered questions that are
   relevant to the intent; asked questions are excluded using stored
   `next_question_id`.
5. Suggested actions are attached, each with `requiresConfirmation: true`.
6. Only if a real provider is configured and the language is not English is the
   answer localized. The localization is rejected unless every number in the
   candidate text appears in the deterministic answer, and the response reports
   `provider.aiUsed` so the UI never claims AI involvement that did not happen.
7. The turn is recorded append-only with the question id.

The Brain never marks an objective achieved, never sets a price, never grants an
entitlement, and never declares legal compliance. Governance findings are read
from the verified library; an unavailable citation stays unavailable.

### Discovery and objectives

- Both Discovery journeys are unchanged and still free to start.
- Reports are immutable versions; the Brain reads the latest and can compare
  with earlier assessments via the stored trend.
- A recommendation becomes an objective only after explicit confirmation, and
  only with a baseline the owner supplies.
- Progress history stays append-only; the Brain explains progress but does not
  write it.

### Dynamic Pricing and approvals

The existing Dynamic Pricing flow (`TalosPricingRecommendation`) is unchanged in
this milestone: plan comparison, checkout and subscription state keep the
behaviour they shipped with. What the window system adds for this area is the
approval surface — `TalosConfirmWindow` is used by the Brain before any suggested
action is treated as accepted, and it is the intended host for plan comparison,
payment confirmation, subscription changes, cancellation and sensitive
permission prompts as those screens are migrated.

The backend remains authoritative for the regional catalog, eligibility,
entitlements, usage limits and quote requirements. AI may explain a
recommendation; it cannot set a price, change a plan or grant access. No action
executes because a window opened.

---

## 5. Language preference persistence

`PUT /api/brain/languages/preferences` accepts exactly five fields:

```json
{
  "languages": ["en", "hi"],
  "conversationLanguage": "en",
  "voiceLanguage": null,
  "reportLanguage": "en",
  "mixedLanguageInput": true
}
```

`LanguagePreferencesSchema` is `.strict()`, so any other key is rejected with
`400 VALIDATION_ERROR`. `updatedAt` is server-owned: it comes back from `GET` and
is written by the upsert, and it must not be echoed back.

That strictness caught a real defect. The window originally sent
`JSON.stringify(preferences)` — the whole `GET` payload, `updatedAt` included — so
every save was rejected and the window stayed open with "Invalid request data".
The client now sends the five accepted fields explicitly, and
`server/tests/floating-window-system.test.ts` asserts both sides: the allowed
fields are present and `JSON.stringify(preferences)` is gone. The schema was not
relaxed.

The conversation language must be one of the selected languages, and
`language preferences` are user-scoped (not organization-scoped), so a user keeps
their selection across workspaces. `GET` after save returns the stored row.

Language toggles update from the previous state rather than the rendered one, so
two selections made inside the same React batch both survive. Selecting a
language that is not the current conversation, report or voice language leaves
those three untouched; deselecting the language they point at moves them to the
first remaining selection and clears a voice language that is no longer valid.
At least one language always stays selected.

Verified against the running app (native provider) on 2026-11-04:

- selecting Hindi and saving produced `PUT /api/brain/languages/preferences`
  `200` and stored `{ languages: ["en","hi"], conversationLanguage: "en" }`;
- a full page reload and a fresh `GET` returned the same selection, and the
  language window reopened with English and Hindi both marked selected while the
  conversation and report selectors offered exactly those two;
- changing only the conversation language to Hindi saved `conversationLanguage:
  "hi"` while `languages`, `reportLanguage` and `mixedLanguageInput` stayed as
  they were;
- a forced `500` (fetch stubbed in the page) kept the window open, showed the
  `role="alert"` message "Could not save language preferences." and re-enabled
  Save; the stored row was unchanged afterwards.

---

## 6. Authentication configuration

The window layer is independent of the identity provider, but the provider
decides whether an account can be created at all:

| Mode | When it is used |
| :--- | :--- |
| Firebase | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` are present and not placeholders. |
| Native | Firebase is not configured; `/api/auth/register`, `/api/auth/login` and the HttpOnly session cookie are used. |

Both paths go through the same windows, the same validation and the same
backend authorization. Neither bypasses CSRF, tenant checks or session expiry.

If the Firebase project has the Email/Password provider disabled, `createUser-
WithEmailAndPassword` fails with `auth/operation-not-allowed`. That is a project
setting, not an application defect. `mapFirebaseError` maps it to a plain
sentence instead of printing the provider string. Enabling it is a console
change, never a code change: Firebase Console → Authentication → Sign-in method
→ Email/Password → Enable. Nothing in this repository changes that setting.

Outstanding console configuration (owner action, not a code change):

1. Authentication → Sign-in method → **Email/Password: Enable** (currently
   disabled, which is why configured-Firebase signup and sign-in cannot be
   completed).
2. Authentication → Settings → Authorized domains: the local `localhost` origin
   and every deployed origin.
3. If email verification or password reset mail is expected, ensure the project
   has a working sender under Authentication → Templates.

Until (1) is done, the Firebase path is **BLOCKED** for signup, login, logout,
recovery and session-persistence verification. It is not reported as passing.

---

## 7. Verification

- `server/tests/floating-window-system.test.ts` — stack ordering, Escape
  ownership, layering, scroll-lock nesting, focus traversal, dialog semantics,
  reduced motion, auth composition, evidence classes, language registry, and the
  preference payload contract.
- `server/tests/business-brain.test.ts` — tenant boundary, evidence
  classification, conflicting records, corrections, one-question policy,
  language switching, objective linking, governance citations, AI authority.
- `npm test` (`vitest run --fileParallelism=false --dir server/tests`):
  **60 files, 678 tests, 678 passed, 0 failed, 0 skipped**, exit code 0
  (2026-11-04). One clean sequential run over the final tree; no suite was
  started while another was running. An earlier run on the same tree before the
  recovery correction was 677/677, also exit 0.
- `npx tsc --noEmit`: exit 0.
- `npm run build` (`tsc && vite build`): exit 0, `✓ built in 9.70s`. The only
  output is the pre-existing warning that `index-*.js` exceeds 500 kB.
- Browser checks at 1440×900 and 390×844: signup, sign-in and recovery windows;
  Escape, focus trap and focus restoration; language window over the Brain
  window; mobile composition. The Brain window was exercised against a native
  auth session because the local Firebase project has Email/Password disabled.

### Browser session of record (2026-11-04)

Run against the Vite dev server with Firebase unset, so the native provider was
in force, signed in as a throwaway owner on the development database:

| Check | Result |
| :--- | :--- |
| Signup window over the landing page | Rendered; account created; session cookie set; `GET /api/auth/me` 200 |
| Sign-in window | Rendered; email/password accepted; nav switched to `Workspace` / `Log Out` |
| Session across a full reload | Survives; `/api/auth/me` still 200 |
| Brain launcher in the workspace | Opens the Brain window over the dashboard |
| Brain window content | Honest gap statement ("0 of 6 core business signals…"), `PROVIDED BY YOU` / `Organization record` evidence labels |
| Language window over the Brain window | Renders above it; Escape closes only the top layer and returns focus to `Languages: HI` |
| Keyboard trap in the Brain window | `aria-modal="true"`; Tab from the last control (Languages) wrapped to the first (Close) and focus stayed inside the dialog |
| Preferences save / reload / single-field change / 500 | All four behaved as described in §5 |
| Logout | `POST /api/auth/logout` path reached; nav returned to `Log In` / `Get Started`; `GET /api/auth/me` → 401 |
| Recovery (native provider) | Recovery window opened from the sign-in pane; submit posted `POST /api/auth/forgot-password` → 200; notice reported that delivery awaits email configuration |
| Legal reading surface (`/privacy`) | Background `overflow: hidden`; document scrolls inside its own pane |

Firebase-configured build (ports 3000/4000): the sign-in window submitted
credentials and surfaced "Email and password sign-in is not available right now."
The underlying cause is `auth/operation-not-allowed` from the project — a
Firebase Console setting, not an application defect. No console setting, key or
credential was changed.

## 8. Reading surfaces

The legal and trust documents (Privacy Policy, Terms of Service, Cookie Policy,
Data Handling, Trust & Governance) are **not** on the Floating Window System.
They keep their own `talos-legal-*` shell: a titled reading window with a section
sidebar and a document dock. It already behaves correctly — long documents
scroll inside the window (`talos-win-main-content`, 2085px content in a 730px
viewport) and the page behind stays locked — but it is a separate implementation.
Migrating it to `TalosFloatingWindow` with a `reading` size is a follow-up, not
something this milestone claims.

Re-measured live on `/privacy` (1440×900): `body` is `overflow: hidden` while the
document is open, and the document itself scrolls in `talos-win-main-content`
(2085px of content in a 730px box), so the background page never scrolls behind
the reading surface.

Five documents exist in this build: Privacy Policy, Terms of Service, Cookie
Policy, Data Handling and the Trust & Governance Center. Footer links for a
Refund Policy, Acceptable Use Policy and Disclaimer are **not** implemented, so
they were not verified and no copy was invented for them. Contact is a `mailto:`
link rather than a document.

## 9. Known limitations

- Deterministic multilingual copy exists for English only; other languages
  depend on a configured provider and are labelled `english_with_note` when it
  is unavailable.
- Voice input and voice output are preference fields, not implemented audio.
- No email provider is configured in this environment (`BREVO_API_KEY`,
  `BREVO_SENDER_EMAIL` and `APP_ORIGIN` are all unset), so password recovery
  mints the single-use token and writes the audit row but cannot deliver the
  message. The window states that instead of claiming delivery. Setting those
  three values enables real delivery; see §10 for the exact contract.
- The Brain reads connected data through existing connector records; no new
  Shopify or marketing-platform scopes were added in this milestone.
- No graph or vector store was introduced. Current context size does not justify
  one; retrieval reads the existing tables.
- Window behaviour is unit-tested at the stack layer and asserted structurally.
  There is no DOM test environment in this repository, so focus trapping and
  keyboard traversal are verified by construction plus browser checks rather than
  by a jsdom suite.
- The local Firebase project rejects email/password sign-up and sign-in
  (`auth/operation-not-allowed`), so browser verification of the signed-in Brain
  used the native provider with Firebase temporarily unset for the test server.
  The same windows and the same backend serve both providers.
- Email verification mail is still sent with the `welcome` template, so it
  carries no verification link, and the app does not serve a `/verify-email`
  route. Email verification therefore cannot be completed end to end. This was
  filed while auditing delivery in §10 and left unchanged because it is outside
  the password-recovery scope of this milestone.
- The legal reading shell is not migrated to the window system (see §8).
- `npm run dev` starts on ports 3000 (app) and 4000 (API); both were left running
  and were not modified in this milestone.

## 10. Password recovery and transactional email (2026-11-04)

### The route

`/reset-password?token=…` is a served route, rendered by
`TalosResetPasswordWindow` on the same floating-window system. Before it existed
the backend mailed a link to a page the app did not serve, so recovery could
never be completed even with email configured.

`App.tsx` marks the path valid, reads the token from `window.location.search`
and keeps it in React state only — never `localStorage`, `sessionStorage` or
analytics. The window requires the new password twice, rejects a mismatch and a
password under eight characters before any request, and reports the server's
reason for a bad link verbatim (invalid, expired, already used). On success it
replaces the URL with `/reset-password` so the spent token does not linger in the
address bar or browser history.

### The flow, with what enforces each step

| Step | Where | Guarantee |
| :--- | :--- | :--- |
| 1. Request | `POST /api/auth/forgot-password` | Always `200`; body is identical for known and unknown addresses (test compares the two objects). IP-throttled by `forgotLimiter`. |
| 2. Mint | `AuthService.requestPasswordReset` | 32 random bytes, stored as SHA-256 only, 60-minute expiry; earlier unused tokens for the user are deleted. |
| 3. Deliver | `EmailService.queueEmail` → `email_send` job → Brevo | The queue row is created only when `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` and `APP_ORIGIN` are all set. Otherwise the service logs the blocker, returns `delivered: false` and queues nothing. |
| 4. Link | `${APP_ORIGIN}/reset-password?token=…` | The trailing slash on `APP_ORIGIN` is stripped; a test asserts the exact `/reset-password?token=[64 hex]` shape. |
| 5. Consume | `POST /api/auth/reset-password` | Single transaction: hash updated, token marked used, all sessions deleted, MFA challenges cleared, audit row written without the token. |
| 6. Reject | same route | Reuse → `400 INVALID_RESET_TOKEN`; expired → `400 RESET_TOKEN_EXPIRED`; a token shorter than the schema minimum never reaches the service. |

`deliveryConfigured` is a platform capability computed before the user lookup,
so it cannot reveal whether an address has an account. The API's `message` and
the window's notice both change when delivery is unavailable ("a reset link will
be sent once email delivery is configured for this deployment"), and the client
treats only an explicit `true` as deliverable — a missing field is not read as
success.

### Brevo requirements

- `BREVO_API_KEY` — v3 API key, sent as the `api-key` header, server-side only.
- `BREVO_SENDER_EMAIL` — must be a **verified sender or verified domain** in
  Brevo (Senders, Domains & IPs). Brevo rejects unverified senders, which would
  surface as a 4xx from the provider, not a silent success.
- `BREVO_SENDER_NAME` — optional display name.
- `APP_ORIGIN` — absolute origin, validated at boot; unset means links cannot be
  built, so delivery reports unavailable instead of sending a relative URL.
- `BREVO_WEBHOOK_SECRET` — shared secret for `POST /api/webhooks/brevo`, which
  records delivery events idempotently and answers `503` when unset.

Acceptance, not optimism: `sendBrevo` requires a 2xx **with a `messageId`**; a
missing id is a failure. `401/403` are reported as an invalid key, `429` and
`5xx`/timeouts as retryable. The worker log line contains the template and the
message id only — never the recipient — and the `email.queued` audit row carries
the template only. The reset URL (and therefore the token) lives only in the
queued job payload, which is what delivery needs.

### Verified on 2026-11-04 (native provider, real HTTP and database)

| Check | Result |
| :--- | :--- |
| Recovery notice with no provider | PASS — `deliveryConfigured: false`; window says delivery is not configured; no `email_send` row created |
| Reset window over `/reset-password?token=…` | PASS — renders, background scroll locked, two password fields |
| Mismatch before submit | PASS — "The two passwords do not match.", no request sent |
| Valid token, new password | PASS — `200`, "Password updated", sessions revoked (`/api/auth/me` → `401`) |
| Token reuse | PASS — `400 INVALID_RESET_TOKEN` |
| Old password / new password | PASS — `401` / `200` |
| Expired token, malformed token | PASS — `400 RESET_TOKEN_EXPIRED` / `400` from the schema (covered by `email-and-reset.test.ts`) |
| Live Brevo delivery | BLOCKED — no API key or verified sender in this environment; nothing was invented to make it pass |

### Firebase, re-confirmed

Project `talos-login` (`talos-login.firebaseapp.com`). An Identity Toolkit
`accounts:signUp` probe with the project's web API key answered
`HTTP 400 OPERATION_NOT_ALLOWED`, and the sign-in window in the browser showed
"Email and password sign-in is not available right now." with no session created
(`/api/auth/me` → `401`). Email/Password is disabled in the project, so **all**
configured-Firebase checks (signup, login, logout, persistence, recovery) are
**BLOCKED**, not passing. Enabling it is an owner console change:

1. Firebase Console → project `talos-login` → Build → Authentication →
   Sign-in method → **Email/Password → Enable → Save**.
2. Authentication → Settings → **Authorized domains**: keep `localhost` and add
   every deployed origin; a missing domain fails with `auth/unauthorized-domain`.
3. Authentication → Templates: confirm the sender and reply-to for the
   provider's own password-reset mail, which is separate from Brevo.

No Firebase setting, key or credential was modified by this milestone.

### Commands

```bash
npx vitest run server/tests/email-and-reset.test.ts \
  server/tests/floating-window-system.test.ts \
  server/tests/auth-repair-and-firebase-verification.test.ts \
  server/tests/firebase-foundation.test.ts
npx tsc --noEmit
npm run build
npm test          # vitest run --fileParallelism=false --dir server/tests
```

## 11. Re-verification (2026-11-05, repo `main` @ `6b846d4`)

A clean re-verification of the current tree after a machine restart. No source
changes were needed; all checks below ran against the committed work plus the
staged milestone files.

| Check | Result |
| :--- | :--- |
| Full suite (`npm test`, sequential, nothing else running) | **PASS — 60 files, 687 passed, 0 failed, 0 skipped**, ~90s |
| Focused: `email-and-reset` + `floating-window-system` + `business-brain` + `auth-and-onboarding-journey` | **PASS — 79/79** |
| `npx tsc --noEmit` | **PASS — exit 0** |
| `npm run build` | **PASS — exit 0**, `✓ built in 12.74s` (only the pre-existing >500 kB chunk warning) |
| Firebase sign-in (build with `VITE_FIREBASE_PROJECT_ID=talos-login`) | **BLOCKED** — `POST identitytoolkit …:signInWithPassword → 400`; window shows "Email and password sign-in is not available right now." No session created. Root cause unchanged: Email/Password provider disabled in project `talos-login`. Console steps in §10 still apply; nothing was changed. |
| Firebase recovery on the same build | **BLOCKED** — goes through `sendPasswordResetEmail`, same disabled provider; window reports "We could not start recovery just now." without claiming delivery. |
| Native signup → workspace → Business Brain (`VITE_FIREBASE_*` blanked) | **PASS** — account created, org scoped, launcher opens the Brain with honest gap statement and `Languages: EN` entry point |
| Language save (Hindi added) | **PASS** — `PUT /api/brain/languages/preferences → 200`; `GET` returns `["en","hi"]` with server-set `updatedAt`; strict schema untouched |
| Session across reload | **PASS** — workspace + launcher return, `/api/auth/me` 200 |
| Browser logout | **PASS** — nav returns to `Log In`; `/api/auth/me` → 401 |
| API login → me → logout → me | **PASS** — 200 → 200 → "Logged out successfully" → 401; wrong password → generic `INVALID_CREDENTIALS`; logout without CSRF → `CSRF_INVALID` |
| Recovery enumeration safety | **PASS** — existing and unknown addresses return byte-identical bodies with `deliveryConfigured: false` |
| Native recovery window message | **PASS** — "a reset link will be sent once email delivery is configured for this deployment"; no false success |
| `/reset-password?token=<invalid>` submit | **PASS** — "This reset link is invalid or has already been used."; token never echoed |
| Legal reading surface, mobile 390px | **PASS** — Privacy Policy + Sign in stack as separate windows; doc scrolls inside `talos-win-main-content` (2945px in 482px); `body` locked |
| Live Brevo delivery | **BLOCKED** — `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_WEBHOOK_SECRET` all unset; nothing sent, nothing mocked as sent |
| Browser console (signed-in + signed-out tabs) | No JS exceptions; only expected 401s (signed-out probes), the handled Firebase 400, and a reduced-motion notice from the test environment |

Observed configuration mismatch (flagged, not changed): the web client points
at Firebase project `talos-login` while the server Admin SDK is configured for
`talos-platform-example`. If Admin credentials ever become live, ID-token
verification will fail across projects and the app will keep falling back to
native sessions — align both sides on one project before relying on Firebase
sessions server-side.

Production was not deployed. No Firebase setting, key, credential, billing
account or customer record was modified. Screenshots added:
`screenshots/verify-mobile-login-legal-stack-390.png`.

## 12. Authentication & email closure (2026-11-05, repo `main` @ `6b846d4`)

No source changes were required or made for this milestone; the working tree is
byte-identical to the §11 state plus this section. All checks ran against the
committed work and the staged milestone files on the running dev servers
(`:3000` Firebase build, `:3001` native build with `VITE_FIREBASE_*` blanked,
`:4000` API).

### Firebase project alignment — resolved as far as code allows

- Web client project comes from `VITE_FIREBASE_PROJECT_ID`; local `.env` sets
  `talos-login`. That is the only real project ID anywhere in configuration.
- `talos-platform-example` (server `FIREBASE_PROJECT_ID`) occurs verbatim in
  the committed `.env.example` and nowhere else: it is the documented
  placeholder, not a project. The local server `FIREBASE_CLIENT_EMAIL` still
  contains `xxxxx`, so `isFirebaseAdminConfigured()` is `false` and every
  Firebase-token path correctly answers `503 FIREBASE_AUTH_UNAVAILABLE` —
  verified by code inspection, never bypassed.
- Intended project: **`talos-login`** (sole non-placeholder evidence). The
  local `.env` was deliberately left untouched: with no service account for any
  project, editing the ID would change nothing and partial secret edits would
  be worse. Owner confirmation needed: (1) `talos-login` is the Brandzy project
  (or name the correct one); (2) supply that project's service-account
  `project_id` + `client_email` + `private_key` together — only then can the
  server verify ID tokens.
- `verifyIdToken` runs against the Admin app's own project, so a client/server
  project skew can never silently validate foreign tokens: it fails closed
  (`401 INVALID_FIREBASE_TOKEN` / `503`).

### Firebase Console provider status — still BLOCKED, re-probed live

- `POST identitytoolkit …:accounts:signUp` with the configured web key →
  **`400 OPERATION_NOT_ALLOWED`** (2026-11-05, timestamped dummy address; no
  account created). `signInWithPassword` → `400` likewise.
- Browser (`:3000`): sign-in submit shows "Email and password sign-in is not
  available right now." No session created; `/api/auth/me` → `401`.
- Recovery on the Firebase build routes through `sendPasswordResetEmail` and
  fails the same way; the window reports "We could not start recovery just
  now." without claiming delivery.
- Owner Console steps (unchanged from §10): project `talos-login` →
  Authentication → Sign-in method → enable **Email/Password** → Save; add all
  Brandzy origins to Authorized domains. No Console value was viewed or changed
  from here.

### Brevo — still unconfigured, still honest

- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_WEBHOOK_SECRET` all blank;
  `EmailService.isConfigured()` false; `queueEmail` throws 503 and queues
  nothing; audit carries template only, never recipient; worker requires a 2xx
  **with `messageId`**.
- Reused, not replaced: no second provider introduced. To enable: set
  `BREVO_API_KEY` (server only), a **verified** `BREVO_SENDER_EMAIL`, and
  `APP_ORIGIN` (absolute origin; links cannot be built without it).

### Verification matrix (this session)

| Check | Status |
| :--- | :--- |
| Focused suites (email-reset, floating-window, business-brain, auth journey, firebase-foundation, auth-repair): 6 files | **PASS — 98/98** |
| Full suite, sequential (`--fileParallelism=false --dir server/tests`) | **PASS — 60 files, 687 passed, 0 failed**, 0 `FAIL` lines |
| `npx tsc --noEmit` | **PASS — exit 0** |
| `npm run build` | **PASS — exit 0**, `✓ built in 9.74s` (pre-existing chunk-size warning only) |
| Native signup/login/logout/session/CSRF/tenant isolation (browser + API) | **PASS** — login → `me` 200 → logout → `me` 401; wrong password generic; logout without CSRF rejected |
| Language preference incl. cross-restart persistence (`["en","hi"]`) | **PASS** |
| Recovery enumeration safety + honest unavailable notice (native) | **PASS** |
| Invalid reset token page | **PASS** — "invalid or has already been used", token never echoed |
| Legal reading surface + mobile 390px login window | **PASS** — new `screenshots/verify-login-window-390.png` |
| Browser console | No JS exceptions; only expected signed-out 401s, the handled Firebase 400, and an environmental reduced-motion notice |
| Firebase signup/login/logout/persistence/recovery | **BLOCKED** — provider disabled in `talos-login`; marked, not faked |
| Live Brevo delivery / actual reset-email receipt | **BLOCKED** — no key, no verified sender |
| Firebase session exchange against a real Admin credential | **NOT TESTED** — no service account exists in this environment |

Production was not deployed. No commit or push was made; all staged/unstaged/
untracked work is preserved as found.

## 13. Configuration-closure pass (2026-11-05, repo `main` @ `6b846d4`)

Small, strictly-scoped changes; runtime authentication, email and Brain code
untouched. External blockers (Firebase provider, Brevo credentials) are unchanged
and remain owner actions.

Changed files:

- `server/tests/email-and-reset.test.ts` — new `classifies Brevo delivery
  failures` test: provider 401 → invalid-key (non-retryable), 429/5xx →
  retryable, 2xx-without-`messageId` → failure, network throw → retryable. All
  via stubbed fetch; nothing may claim success without a provider `messageId`.
- `server/tests/firebase-foundation.test.ts` — two new tests: (6) Admin
  bootstrap fails closed on placeholder/missing credentials and diagnostics
  leak no secret material; (7) an RS256 token minted for the real client
  project (`aud`/`iss` `talos-login`) is not honored without Admin (503, no
  session cookie) — the project-mismatch invariant.
- `.env.example` — comment added: server `FIREBASE_PROJECT_ID` and client
  `VITE_FIREBASE_PROJECT_ID` must be the same project. No values changed; no
  project asserted.

Verification (this pass):

| Check | Status |
| :--- | :--- |
| New tests + neighbours (`email-and-reset`, `firebase-foundation`) | **PASS — 19/19** |
| Full suite, sequential | **PASS — 60 files, 690 passed, 0 failed** (687 prior + 3 new), 0 `FAIL` lines |
| `npx tsc --noEmit` / `npm run build` | **PASS — exit 0** / **PASS — exit 0**, `✓ built in 8.97s` |
| Native login → workspace → Brain Q&A (browser, `:3001`) | **PASS** — grounded answer citing "1 statement from you", deterministic-answer label, honest unknowns, single follow-up question |
| Firebase provider / live Brevo | **BLOCKED** — unchanged; re-probed `OPERATION_NOT_ALLOWED` earlier today; creds still absent |

Remaining owner actions (unchanged): confirm `talos-login`; enable
Email/Password + authorized domains; supply that project's service-account
trio; supply Brevo key + verified sender + `APP_ORIGIN`. Never paste secrets
into chat or source.
```
