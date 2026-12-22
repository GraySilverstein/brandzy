# Business Discovery

Two free assessment journeys on one surface at `/discovery`:

| Journey | `assessment_type` | Audience | Report |
| :--- | :--- | :--- | :--- |
| Business idea validation | `idea` | Aspiring founders, early-stage ideas | Problem/customer/market/business-model reading, risks, unknowns, validation experiments, 30/60/90-day roadmap. |
| Existing business assessment | `business` | Operating businesses | Current state, desired state, goal-gap analysis, priority actions, roadmap, KPIs. |

Both accept partial answers, allow custom goals and a custom time horizon, and
both start without an account.

## The backend owns the assessment

`server/src/discovery/engine.ts` produces every report deterministically from
submitted answers: dimension scores, bands, evidence labels, gaps, experiments,
roadmap and measures. It never states a market size, competitor metric, demand
level or financial projection, and every dimension is labelled with its basis
(`user_input`, `model_reasoning`, `estimate`, `unknown`). Dimensions with no
input are scored `0` and the report names them as unknown instead of guessing.

AI is an optional narrator and cannot alter the score. `server/src/discovery/ai.ts`
asks the configured provider only for prose (headline, summary, section
narratives), validates it against `NarrativeEnrichmentSchema`, and applies it
only when it parses. Any failure — timeout, quota, malformed JSON, provider
down — leaves the deterministic report in place and records the provider that
actually produced the text (`discovery_reports.provider`, `model`, `ai_used`).

Defaults, deliberately conservative for a public surface:

- `DISCOVERY_AI_ENABLED=true` — signed-in assessments may be narrated.
- `DISCOVERY_ANON_AI=false` — anonymous assessments are deterministic, so an
  unauthenticated visitor cannot spend provider credits. Enable only with a
  configured budget.
- No provider is ever switched silently; the registry resolves the provider
  from configuration exactly as the rest of Brandzy does.

## Abuse protection

| Control | Default | Notes |
| :--- | :--- | :--- |
| `DISCOVERY_RATE_MAX` | 12 / 15 min | Creation and regeneration, per IP (shared counter store). |
| `DISCOVERY_ANON_DAILY_MAX` | 3 / day | Counted from persisted rows, per hashed IP. |
| `DISCOVERY_USER_DAILY_MAX` | 10 / day | Per user. |
| `DISCOVERY_ORG_DAILY_MAX` | 25 / day | Per organization. |
| `DISCOVERY_MAX_INPUT_CHARS` | 12 000 | Rejected with `413` before any work. |
| `DISCOVERY_MAX_CONCURRENT` | 3 | In-flight generation per scope. |
| `DISCOVERY_DUPLICATE_WINDOW_SECONDS` | 120 | An identical submission inside the window returns the stored assessment (`027_discovery_request_fingerprints.sql`) instead of generating a second one. |
| `DISCOVERY_ANONYMOUS_RETENTION_DAYS` | 30 | `expires_at` on anonymous rows; expired rows stop being readable. |

Quotas are counted from rows, not memory, so they hold across instances and
survive a restart. The daily windows roll forward; nothing is unbounded.

## Anonymous data, ownership and retention

An anonymous assessment is reachable only by presenting the opaque token whose
hash is stored on the row (`anonymous_token_hash`). The raw token is never
persisted or logged, and `anonymous_ip_hash` exists only for the quota and is
cleared on claim.

Claiming an anonymous assessment into an account requires the token plus an
authenticated session; the claim refuses any row that already has an owner, so
one visitor cannot take another's report. Claimed reports move to the caller's
resolved organization — never to an organization id supplied by the client.

`discovery_assessments.status` is `complete`, `expired` or `deleted`. Deletion
is a soft state, so nothing is destroyed by an ordinary request and retention
remains inspectable.

## Versioning

Generating again inserts a new `discovery_reports` row with `version + 1`. No
historical report is overwritten, so assessments stay comparable. Reports record
provider, model and `ai_used`.

## Governance integration

Reports include a `governance` block built by `server/src/discovery/context.ts`
from Brandzy's existing regulatory library — not by a model, and not by a second
compliance engine.

- Which checks appear is decided deterministically from the business description
  (industry, products, channels, website, markets). At most four are included.
- A citation appears only when `regulatoryLibraryService` holds a verified
  source **and** a verified provision for that check. Until an operator verifies
  the official document, the check is returned as `insufficient_evidence` with
  the reason, which is the honest answer rather than a plausible-looking finding.
- Each citation carries `obligationClass`: `legal_obligation`, `guidance`,
  `industry_standard` or `platform_policy`. Industry standards and private
  platform policies are never presented as law.
- Only verbatim, page-referenced text is shown as a quotation.
- The block always states that it is not legal advice.

To make a requirement citable, an operator uses the platform governance
workflow: register the source, register its provisions, then verify each one
against the publisher allowlist. Eligibility is re-evaluated on every read, so
an expired, superseded or withdrawn source stops being cited without a report
being touched. No discovery code and no model can mint a citation. The lifecycle,
permissions and citation ledger are documented in
[regulatory-evidence-operations.md](regulatory-evidence-operations.md).

Every citation is written to a `discovery_report_citations` ledger. If the
evidence behind it later changes status, the ledger row is flagged — the stored
report keeps the evidence it was generated with, and its citation impact is
visible to the operator.

## Evidence provenance

Every report carries two provenance layers:

1. Each dimension and evidence line has a `basis`: `user_input`,
   `connected_data`, `verified_external`, `model_reasoning`, `estimate` or
   `unknown`. A claim with no evidence is labelled `unknown` rather than given a
   default.
2. `sourceUsage` states whether manual input was used, whether any connected
   data was actually **retrieved** (`dataRetrieved`), and lists connectors that
   exist but were **not** used in this assessment (`usedInThisAssessment: false`).
   Today no assessment reads connector records, so `dataRetrieved` is always
   false and the report says so.

## Objectives and progress

Objectives (`discovery_objectives`) support a baseline, target, unit, deadline,
responsible user, evidence note and pillar list. Two rules are enforced
server-side:

- A target without a recorded baseline is rejected (`BASELINE_REQUIRED`). Brandzy
  does not estimate a starting measurement.
- The responsible user must be an active member of the same organization.

Progress readings are appended to `discovery_objective_progress` and the
objective's `progress` (0–100) is moved to the latest reading. History is never
rewritten, so a trend is available without trusting a single mutable number.

## Continuous intelligence

- `GET /assessments/:id/compare` compares the latest two versions of one
  assessment; `?against=<assessmentId>` compares two saved assessments. Both
  sides must belong to the caller's organization.
- The comparison reports dimension deltas, risks and opportunities added or
  resolved, governance citations gained or lost, and objective progress. It
  never extrapolates, and it states that a score movement reflects changed
  evidence, not proven business improvement.
- `GET /insights` returns the organization's assessment history, a report trend
  and objective totals (including how many have a baseline and how many are
  overdue). Missing data is not estimated.

## Endpoints

All under `/api/discovery`. Reads are scoped by the resolved organization;
cross-tenant ids return the same `404` as a missing report.

| Method | Route | Notes |
| :--- | :--- | :--- |
| POST | `/assessments` | Create (anonymous or authenticated). Rate-limited, quota-checked, replay-protected. |
| GET | `/assessments` | List the caller's organization assessments. |
| GET | `/assessments/:id` | One assessment with its current report version. |
| GET | `/assessments/:id/compare` | Compare versions, or two saved assessments with `?against=`. |
| POST | `/assessments/:id/claim` | Attach an anonymous assessment to the session's organization. |
| POST | `/assessments/:id/versions` | Generate the next report version. |
| GET | `/assessments/:id/versions` | Version history. |
| DELETE | `/assessments/:id` | Soft-delete, owner roles only. |
| GET | `/insights` | Assessment trend and objective summary. |
| GET/POST | `/objectives` | Business objectives, organization-scoped. |
| PATCH | `/objectives/:id` | Update status, measure, baseline, target, owner or horizon. |
| GET/POST | `/objectives/:id/progress` | Progress history and appended readings. |

## Known limitations

- The provider mix was verified with the deterministic engine and mocked
  providers in tests. Live Gemini/Groq/OpenRouter behaviour depends on the
  operator's keys and the provider's current free-tier terms; a live narrated
  run was not performed as part of this work.
- Anonymous quota keys on the effective client address. Behind a shared NAT the
  3-per-day anonymous budget is shared by everyone behind it.
- Concurrency limits are per instance; the persisted daily quotas are the
  cross-instance bound.
- The regulatory library currently covers Indian requirements. A business whose
  jurisdiction is not established receives `applicability: unknown` and an
  explicit note, not a guessed obligation.
- Connectors are listed for context only; assessments do not yet read their
  records. Shopify/marketing-platform ingestion into an assessment is a future
  step that must obtain explicit consent and revalidate tenant ownership.
