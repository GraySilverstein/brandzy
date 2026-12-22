# Regulatory Evidence Operations

The regulatory library already stored sources, provisions and check mappings. This
milestone makes it *operable*: an explicit evidence lifecycle, an append-only
history, provision-level verification, and a citation ledger that connects a
stored provision to the reports that relied on it — without rewriting a single
generated report.

The governing rule is unchanged and is enforced in code:

> A check may cite a provision only when an operator is recorded as having
> verified **both** the provision and its parent source, and the source is
> current, in force and unexpired. Anything else is reported as missing evidence.

No model — Gemini, Nemotron or otherwise — can create, widen, upgrade or renew a
citation. The AI layer receives the governance block as context; it never writes
to it.

## Schema (migration 029)

`029_governance_evidence_operations.sql` is additive. No historical migration was
edited.

| Object | Purpose |
| :--- | :--- |
| `governance_sources` (7 new columns) | `applicable_categories_json`, `expiry_date`, `last_verified_at`, `verified_by`, `verification_rationale`, `original_reference`, `revision`. |
| `governance_provisions` (11 new columns) | Title, jurisdiction, applicability conditions, effective/expiry dates, official location, categories, verifier identity, `verified_at`, rationale, `revision`. |
| `governance_evidence_events` | Append-only lifecycle log: subject, action, actor, actor permission, from/to status, reason. |
| `governance_source_snapshots`, `governance_provision_snapshots` | The row as it was *before* each change, keyed by revision. |
| `discovery_report_citations` | Report → provision ledger, with `flagged_at` / `flag_reason` for historical impact. |

Append-only is a database property, not a convention: `BEFORE UPDATE` and
`BEFORE DELETE` triggers abort on the event and snapshot tables, so neither the
API nor a direct connection can rewrite evidence history.

## Lifecycle

```
draft ──submit──► pending_verification ──verify──► verified
                          │                            │
                          ├──reject──► rejected         ├──expire──► expired
                          │                            ├──supersede──► superseded
                          │                            └──withdraw──► withdrawn
```

- `withdrawn` is terminal. A withdrawn source cannot be edited, re-submitted or
  re-verified; a replacement is registered as a new source so the withdrawal stays
  in the record.
- `superseded` means a newer version exists. It is never current authority, but it
  is not an allegation of error.
- `expired` is set explicitly or by date. Citable eligibility re-checks the date
  on every read, so an expiry that passed overnight stops being citable without
  anyone clicking anything.
- Reject, expire, supersede and withdraw all require a reason of at least 10
  characters. Verification requires at least 20, plus an official publisher URL
  and a retrieval date.

### What verification actually requires

`verifySource` refuses when:

1. the caller has no platform operator identity (defence in depth — the route
   already requires a grant), or
2. the URL is not on the official domain allowlist for that issuing authority
   (secondary summaries cannot be cited as legal evidence), or
3. the rationale is under 20 characters, or
4. a recorded date does not parse, or
5. the source is withdrawn.

A reachable URL is not tested, because reachability is not evidence of accuracy.

Provisions are verified separately. A verified source does **not** make its
provisions citable; each provision carries its own status, verifier and timestamp.
A provision registered as a direct quotation without captured text is rejected,
and text that is Brandzy's own reading cannot be recorded as a quotation.

## Permissions

Added to the existing platform catalog (see
[platform-administration.md](platform-administration.md)). Tenant owners and
tenant administrators hold none of them and cannot acquire them over HTTP.

| Permission | Scope |
| :--- | :--- |
| `governance.sources.read` | Library, checks, source/provision detail, history, citation impact. |
| `governance.sources.manage` | Register/edit sources, register provisions, submit for verification. |
| `governance.sources.verify` | Status transitions: verify, reject, expire, supersede, withdraw. |

Preparation and authority are split so one operator can draft and another can
verify. Every route checks one named permission; there is no "any governance
permission" shortcut. Each allowed and denied attempt is written to
`platform_admin_audit`, and each successful transition also writes a
`governance_evidence_events` row.

## API

Mounted at `/api/platform/governance`, authenticated, rate-limited by
`platformLimiter`, `Cache-Control: no-store`, and mounted *before* the general
`/api/platform` router so no broader middleware can pre-empt the finer check.

| Method | Route | Permission |
| :--- | :--- | :--- |
| GET | `/sources` | `governance.sources.read` |
| GET | `/sources/:id` | `governance.sources.read` |
| GET | `/sources/:id/impact` | `governance.sources.read` |
| GET | `/provisions/:id` | `governance.sources.read` |
| GET | `/checks` | `governance.sources.read` |
| GET | `/events` | `governance.sources.read` |
| POST | `/sources` | `governance.sources.manage` |
| PATCH | `/sources/:id` | `governance.sources.manage` |
| POST | `/sources/:id/submit` | `governance.sources.manage` |
| POST | `/sources/:id/provisions` | `governance.sources.manage` |
| POST | `/sources/:id/verify` | `governance.sources.verify` |
| POST | `/sources/:id/reject` | `governance.sources.verify` |
| POST | `/sources/:id/expire` | `governance.sources.verify` |
| POST | `/sources/:id/supersede` | `governance.sources.verify` |
| POST | `/sources/:id/withdraw` | `governance.sources.verify` |
| POST | `/provisions/:id/verify` | `governance.sources.verify` |
| POST | `/provisions/:id/reject` | `governance.sources.verify` |
| POST | `/provisions/:id/expire` | `governance.sources.verify` |
| POST | `/provisions/:id/withdraw` | `governance.sources.verify` |

The tenant-facing `/api/governance` routes stay read-only for library browsing and
never expose lifecycle writes.

## How a citation reaches a report

1. A check is planned from the assessment answers (deterministic rules).
2. `citableProvisionsForCheck` returns only eligible provision/source pairs, plus
   a reason for each exclusion.
3. The report records the citation with its provenance: source title, issuing
   authority, obligation class (`legal_obligation` vs `industry_standard` vs
   `platform_policy`), section/clause, verbatim excerpt only when it is a direct
   quotation, official URL, retrieval date, both statuses, effective and expiry
   dates, verifier timestamp, and explicit limitations.
4. `recordReportCitations` writes the ledger row. Failure here is swallowed on
   purpose: citation bookkeeping must never prevent a report from being stored.
   The report keeps its citation; only the impact ledger is missing.
5. Later, if that source or provision expires, is superseded or is withdrawn,
   `flagCitations` marks the ledger rows. The stored report stays byte-for-byte as
   generated; the flag says the evidence is no longer current authority.

Where the operating jurisdiction is not established, Brandzy cites nothing and says
so. It does not substitute Indian provisions for an unknown jurisdiction, and it
does not guess an obligation.

## Console

`TalosRegulatoryPanel` adds a **Regulatory evidence** view to the existing
platform console, shown only when the operator holds a governance permission. It
supports listing and filtering sources, registering and submitting a source,
registering provisions, the full transition set with reason capture, and seeing
citation impact ("N stored report citations, M flagged"). Read-only operators get
the same views with write controls absent rather than failing on submit.

## Verification performed

- `server/tests/governance-evidence-operations.test.ts`: permission matrix
  (tenant owner/admin/member denied, read-only operator denied on writes,
  manage-without-verify denied on transitions), lifecycle legality, append-only
  triggers, snapshot reconstruction, citation gating (unverified provision not
  citable, verified-but-expired not citable, superseded not citable), citation
  flagging without report mutation, and route-level `403`s.
- `server/tests/governance-compliance.test.ts` and
  `server/tests/business-discovery-continuity.test.ts` were extended to assert
  that a report cites only verified material and that historical reports survive
  an evidence change.
- Full suite, `tsc --noEmit` and `npm run build` pass.

## Operations continuity (030)

- Coverage: `GET /api/platform/operations/governance/coverage` reports check-based
  coverage (not document counts) with verified/unverified/missing/expiring/conflicting/
  unknown indicators, by jurisdiction, authority, category and status.
- Alerts: `governance_alerts` with `alert_key` dedup (`library.zero_verified`,
  `check.no_evidence.*`, `source.expired/expiring/superseded/withdrawn`).
  Refresh is idempotent; re-occurring conditions reopen.
- Queues: `governance_review_tasks` (retrieval, verification, expiry, change,
  conflict, impact) with priority; only a human operator can verify.
- Freshness: `runFreshnessCheck` (queue type `governance_freshness`) re-checks
  stored official URLs with bounded timeouts, records
  `governance_retrieval_attempts`, hashes bytes, creates review tasks on change
  or unavailability, and flags citations without editing reports. A 200 does not
  mean authoritative; a hash match does not prove the law is in force.
- MFA: privileged evidence actions (`verify/reject/expire/supersede/withdraw`)
  require a recent TOTP step-up (`platform_admin_mfa*`, 30-minute window, 5-attempt
  lockout). Enrollment is per-operator; failures are audited.
- Impact: historical reports stay byte-for-byte; the ledger flag says the evidence
  is no longer current, and reassessment creates a new version.

## Known limitations

- The library's coverage is Indian requirements. Other jurisdictions return
  `applicability: unknown`, not a best guess.
- Verification is a human assertion that a document was reviewed at a URL. Brandzy
  stores the claim and the rationale; it does not cryptographically attest the
  document.
- Freshness fetches are best-effort (timeouts, redirects, PDFs, CAPTCHAs and
  allowlist changes are recorded as unknown, never as withdrawal).
- Live external verification of government portals was not performed. Tests use
  stored records and controlled fixtures.
