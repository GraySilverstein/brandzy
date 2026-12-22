# Platform Administration

Operator access to platform-global data (the system audit feed, administrative
actions) is a **separate authority axis** from tenant roles.

`memberships.role` answers "what may this person do inside their own
organization" and tops out at `owner`. It can never authorize a global
operation. A tenant owner who supplies another tenant's `X-Organization-Id` still
holds no platform authority, and no header, JWT claim or request body can grant
it.

## Identity model

Two tables, no seeded rows:

| Table | Purpose |
| :--- | :--- |
| `platform_admins` | One row per operator: status (`active`/`revoked`), grant provenance, revocation provenance, reserved `mfa_enrolled_at`. |
| `platform_admin_permissions` | Explicit per-permission grants. An operator does **not** implicitly hold every permission. |
| `platform_admin_audit` | Administrative trail: every grant, revocation, allowed read and denied attempt. |

Nothing is inserted by the migration. A platform administrator exists only after
an operator runs the grant command below, so there is no self-service path and no
privilege to inherit.

## Permissions

Least privilege is enforced at each check site, not at grant time.

| Permission | Allows |
| :--- | :--- |
| `system_audit.read` | Read the system audit feed and its aggregate stats. |
| `system_audit.export` | Export the feed (bounded, audited). |
| `system_audit.retention.manage` | Run a bounded retention purge. |
| `platform.security.read` | Read the administrative audit trail. |
| `platform.users.manage` | Reserved for user administration. |
| `platform.sessions.revoke` | End every session for a user (incident response). |
| `governance.sources.read` | Read the regulatory library, its checks and its evidence history. |
| `governance.sources.manage` | Register and edit sources, register provisions, submit for verification. |
| `governance.sources.verify` | Move evidence to `verified`/`rejected`/`expired`/`superseded`/`withdrawn`. |

Write and verify are split on purpose: the operator who prepares a source is not
necessarily the one allowed to declare it authoritative. See
[regulatory-evidence-operations.md](regulatory-evidence-operations.md).

## Granting and revoking

The only write path is the operator CLI. There is deliberately no HTTP route
that creates or widens platform authority.

```bash
# grant (additive per permission)
npx tsx server/src/scripts/platform-admin.ts grant \
  --email ops@example.com \
  --permissions system_audit.read,system_audit.export \
  --reason "on-call security rotation"

# inspect
npx tsx server/src/scripts/platform-admin.ts list

# revoke: deletes the grants AND every session for that user, so an issued JWT
# cannot outlive the revocation
npx tsx server/src/scripts/platform-admin.ts revoke \
  --email ops@example.com --reason "left the rotation"
```

`--user-id <id>` is accepted instead of `--email`. Re-running `grant` with an
additional permission adds it and leaves the rest intact.

## Step-up requirement

Every platform request must come from a session created within
`PLATFORM_ADMIN_SESSION_MAX_AGE_MINUTES` (default 60). Older native sessions are
refused with `PLATFORM_REAUTH_REQUIRED` and the operator must sign in again.
Firebase ID tokens already expire in about an hour, so the same bound applies to
them by construction. `mfa_enrolled_at` exists to record a future second factor;
it is not yet enforced.

## API

All routes live under `/api/platform`, require authentication, and are gated by a
specific permission. Responses are `Cache-Control: no-store`. A caller without
authority receives `403 PLATFORM_ACCESS_DENIED` regardless of whether the account
exists or lacks one permission — the two cases are not distinguishable.

| Method | Route | Permission |
| :--- | :--- | :--- |
| GET | `/api/platform/me` | none (returns your own grants, or `null`) |
| GET | `/api/platform/system-audit` | `system_audit.read` |
| GET | `/api/platform/system-audit/stats` | `system_audit.read` |
| GET | `/api/platform/system-audit/export` | `system_audit.export` |
| POST | `/api/platform/system-audit/retention/purge` | `system_audit.retention.manage` |
| GET | `/api/platform/admin-audit` | `platform.security.read` |
| POST | `/api/platform/users/:userId/sessions/revoke` | `platform.sessions.revoke` |

### Feed filters

Only these fields are filterable; each is validated against a fixed allowlist and
bound as a parameter. Unknown values are rejected with `400` rather than ignored.

| Query | Notes |
| :--- | :--- |
| `limit` | 1–100 (default 25). |
| `cursor` | Opaque keyset cursor from `nextCursor`. |
| `action` | Plain action name, e.g. `shopify.webhook.invalid_signature`. |
| `category` | `system`, `webhook`, `auth`, `authorization`, `billing`, `commerce`, `ai`, `governance`. |
| `severity` | `info`, `warning`, `critical`. |
| `status` | `recorded`, `rejected`, `unmatched`, `failed`. |
| `source` | Producing service, e.g. `shopify-webhook`. |
| `organizationId` | The organization the event *referenced*; it need not exist. |
| `from`, `to` | ISO-8601 timestamps. |

Pagination is keyset-based on `(created_at, id)`, so paging cannot be used to make
the database walk the table repeatedly.

### What is never returned

`details` is recursively sanitized before it leaves the service: keys matching
secret shapes (`token`, `secret`, `signature`, `password`, `credential`,
`authorization`, `cookie`, `card`, `raw_body`, `payload`, …) become
`[redacted]`; strings are truncated at 200 characters; depth is bounded at 3 and
arrays at 20 items. The human-readable `description` is built from the action and
entity type, never from the payload.

## Retention

- Documented window: `PLATFORM_AUDIT_RETENTION_DAYS` (default 180).
- A purge requires `system_audit.retention.manage`, an explicit
  `confirm: "PURGE"`, and an `olderThanDays` at or above
  `PLATFORM_AUDIT_MIN_RETENTION_DAYS` (default 90). Below that floor it returns
  `400 RETENTION_FLOOR`.
- A purge deletes at most 5000 rows per call, oldest first, and is itself
  recorded both in `platform_admin_audit` and as a
  `system_audit.retention.purged` event.
- There is no route that deletes a chosen event, and tenant `audit_logs` are
  never touched by a system retention purge.

## Alerting

`server/src/services/security-alert.service.ts` counts signals per window and
emits one `[SECURITY_ALERT]` structured log line when a threshold is crossed, plus
an optional `POST` to `SECURITY_ALERT_WEBHOOK_URL`.

| Kind | Threshold | Severity | Wired at |
| :--- | :--- | :--- | :--- |
| `audit_write_failure` | 1 / 10 min | critical | `AuditService` failure path |
| `platform_admin_denied` | 3 / 5 min | critical | platform authorization |
| `invalid_webhook_signature` | 5 / 5 min | critical | webhook verification |
| `cross_tenant_attempt` | 3 / 5 min | critical | tenant boundary |
| `authorization_failure` | 20 / 5 min | warning | role/permission denials |
| `auth_failure` | 25 / 5 min | warning | authentication |
| `webhook_volume` | 500 / min | warning | webhook ingress |
| `traffic_spike` | 300 / min | warning | API ingress |

Alert payloads carry a kind, severity, count, window, route and reason code —
never a token, credential, payload or customer identifier. Delivery is
fire-and-forget with a timeout; a sink outage is logged once and never retried in
a loop.

## Known limitations

- **Shared rate-limit counters rely on SQLite.** `RATE_LIMIT_STORE=sqlite` (the
  default) makes every instance serving the same database share one quota. It is
  not a substitute for Redis when instances do not share a database file.
- **Multi-process verification is structural, not empirical.** The shared store
  is covered by `server/tests/rate-limit-shared-store.test.ts`, which proves no
  in-process state is required for enforcement. A two-machine run against one
  database has not been executed here.
- **MFA is reserved, not enforced.** `platform_admins.mfa_enrolled_at` records
  enrolment for future enforcement.
- **The feed is not a SIEM.** Retention is bounded and there is no streaming
  export; forward `[SECURITY_ALERT]` lines to your alerting tool for real-time
  paging.
