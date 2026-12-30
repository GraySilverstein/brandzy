# Brandzy Automation Architecture

**Status:** Designed and prepared for the native Wix site. **Nothing in this document is deployed or live.** Wix authentication was not available in this environment, and no Brevo or Wix Bookings credentials exist. The Velo backend code has not been executed inside Wix.
**Date:** 2026-12-24
**Scope:** Native Wix site with Wix CMS, Velo backend, Wix Automations, Wix Bookings and optional Brevo transactional email.

---

## 1. Principles

- Brandzy is a studio, not a software product. Automation exists to answer enquiries reliably and keep the studio organised.
- No public administrative endpoints. Admin work uses Wix dashboard roles and Admin-only CMS permissions.
- No marketing email without explicit consent. An enquiry is not newsletter consent.
- No automation is described as working until it has been tested with real credentials on the published site.
- No secrets in code, Git, logs or documentation.

---

## 2. Lead Management (enquiry pipeline)

### 2.1 Flow

```
Visitor submits contact / service enquiry form
  │
  ▼
Velo page code (contact-page.js or service-detail-page.js)
  · disables button, shows "Sending…", records start time
  · sends payload to backend web method submitEnquiry()
  │
  ▼
backend/leads.web.js  (Velo web method, Permissions.Anyone)
  1. validateEnquiry() — lead-validation.js
     name 2–100 · email valid, ≤180 · company ≤140
     website optional http(s) URL, ≤240 · service in 12-slug allowlist
     message 10–2000 · consent must be true · source allowlist
  2. Honeypot (hpField) must be empty; elapsedMs < 800ms → silent bot success
  3. Duplicate window: SHA-style hash of email + service + message
     checked against BrandzyLeads for the last 15 minutes
  4. Per-email rate limit: max 5 enquiries per 10 minutes
     (BrandzyRateLimits, keyed by hashed email + time bucket)
  5. Insert into BrandzyLeads with status "new" (suppressAuth backend write)
  6. Optional Brevo emails (acknowledgement + internal notification)
     failures recorded, lead is never lost or rolled back
  7. Return { ok, leadId, duplicate, message } or field errors
  │
  ▼
Page shows success / field errors in a live region; keeps entered values on error
```

### 2.2 Files

| File | Role |
| --- | --- |
| `wix-native/velo/backend/lead-validation.js` | Pure validation, normalisation, hashing, HTML escaping. Unit-tested with Node. |
| `wix-native/velo/backend/leads.web.js` | Web method `submitEnquiry`: dedupe, rate limit, CMS write, optional Brevo. |
| `wix-native/velo/backend/maintenance.js` | Scheduled cleanup of expired rate-limit rows. |
| `wix-native/velo/backend/jobs.config` | Hourly job definition (UTC). |
| `wix-native/velo/page/contact-page.js` | Contact page interactions and service dropdown population. |
| `wix-native/velo/page/service-detail-page.js` | Service dynamic page enquiry form with fixed service interest. |
| `wix-native/cms/collections.md` | Collection IDs, fields, permissions. |

### 2.3 Controls

| Requirement | Implementation | Status |
| --- | --- | --- |
| Server-side validation | `validateEnquiry()` runs inside backend web method, not only in the browser | Code provided, Node tests pass; **not run in Wix** |
| Duplicate submissions | 15-minute `dedupeKey` window on email + service + message; repeated submit returns the same success state without a second lead | Code provided, unit-tested helper; **not run in Wix** |
| Abuse protection | Hidden honeypot, minimum fill time 800ms, per-email limit 5 per 10 minutes, Wix edge/WAF | Code provided; **not tested in Wix**. Wix edge/WAF is a platform control and its rules were not inspected. |
| Failure handling | Validation errors map to fields; DB failure returns generic message; email failure never removes the lead | Code provided; **not run in Wix** |
| Lead status | `status: "new"` on insert; lifecycle `new → contacted → qualified → proposal → won / lost / spam` managed in Wix CMS by staff | Documented; collection not created |
| Service interest | `serviceSlug` + `serviceTitle` captured from dropdown or dynamic page item | Code provided |
| Secure admin access | `BrandzyLeads` and `BrandzyRateLimits` set to Admin-only in CMS; staff use Wix dashboard roles | Documented; **not configured** |
| Success/error feedback | `#formStatus` live region; inline field errors; disabled submit while sending | Code provided |

### 2.4 Limitations and risks

- Wix CMS has no atomic increment, so the per-email rate limiter is best-effort. The true concurrency limit relies on Wix platform protection plus the duplicate window.
- The limiter cannot see the client IP from a backend web method. IP-level throttling is left to Wix edge protection. Do not claim IP rate limiting in the privacy notice.
- The duplicate window protects against rapid resubmits and double clicks, not deliberate abuse from different addresses.
- No file attachments are accepted. Do not add uploads without a separate malware and size review.
- Staff must not put sensitive personal data in free-text `notes`.

---

## 3. Email Workflows

### 3.1 Current state

| Provider / capability | State |
| --- | --- |
| Brevo REST from Velo backend | Code path prepared in `leads.web.js`; **unconfigured and untested** |
| Wix native transactional/automation email | Available through Wix Automations when the site is on a plan that includes the needed features; **not configured** |
| Wix Bookings notifications | Available if Wix Bookings app is added; **not installed** |
| Newsletter subscription | **Not implemented** — requires a separate consented workflow |

Brevo is **not** a native Wix Automations action. The two practical paths are (a) the Velo backend code in this kit (direct Brevo REST call with secrets) or (b) a connector such as Zapier/Make. This kit uses path (a); no third-party automation connector is installed.

### 3.2 Planned workflows

| Workflow | Trigger | Content | Consent | Status |
| --- | --- | --- | --- | --- |
| Enquiry acknowledgement | `submitEnquiry` saved a lead | "Thank you for contacting Brandzy" + copy of what they sent; explicitly says they were not added to a marketing list | Transactional response to the person's own enquiry | Prepared, not tested |
| Internal lead notification | Same | Name, email, company, website, service, message; reply-to set to enquirer | Internal operational | Prepared, not tested |
| Consultation confirmation | Wix Bookings "Session booked" | Native Wix Bookings confirmation with time zone | Transactional | Not configured |
| Booking reminder | Wix Bookings reminder setting | Native reminder | Policy-driven | Not configured |
| Follow-up after enquiry | Staff action / Wix Automations on CMS status change (optional) | Manual, personal follow-up; no automated marketing | Operational | Not configured |
| Newsletter | Separate opt-in form | Explicit checkbox "Send me occasional studio notes"; double opt-in where required; unsubscribe link in every email | Explicit, separate, recorded | Not implemented |
| Unsubscribe | Provider unsubscribe link / Wix email settings | Immediate suppression in the sending platform | Required | Not implemented |

### 3.3 Secrets required for Brevo (Wix Secrets Manager)

| Secret name | Purpose |
| --- | --- |
| `BREVO_API_KEY` | Brevo transactional API key (starts with `xkeysib-`; never commit) |
| `BREVO_SENDER_EMAIL` | Verified Brevo sender address |
| `BREVO_INTERNAL_EMAIL` | Studio inbox that receives new-enquiry notifications |
| `BREVO_SENDER_NAME` | Optional, defaults to `Brandzy Studio` |

Without `BREVO_API_KEY` and `BREVO_SENDER_EMAIL`, the lead is still saved and `acknowledgementStatus` / `notifyStatus` become `skipped_not_configured`. The UI never says an email was sent.

**Do not enable both** the Velo Brevo emails and a Wix Automation that sends on the same lead, or the visitor will receive two acknowledgements. Choose one path.

### 3.4 Testing checklist before claiming email works

1. Add the secrets in Wix Secrets Manager with a verified sender.
2. Submit a real enquiry on the published site.
3. Confirm the lead exists in `BrandzyLeads` with `acknowledgementStatus: sent` and `notifyStatus: sent`.
4. Confirm the acknowledgement arrives and the internal notification arrives with correct reply-to.
5. Submit the same enquiry again within 15 minutes; confirm no second lead and no second email.
6. Break the Brevo key deliberately in a test copy; confirm the lead still saves and status shows `failed`.

---

## 4. Consultation Booking

Use **Wix Bookings** as the native booking provider. It is not installed or configured on the Brandzy site today; no booking integration is invented.

### 4.1 Required setup (owner action in Wix dashboard)

1. Add the **Wix Bookings** app to the native site.
2. Create a free service, e.g. **"Discovery call — 20 minutes"**, with a short description and a video-call or phone location.
3. Set staff availability and the booking window (recommend at least 2 working days ahead, cut-off 4–24 hours before).
4. **Time zones:** choose how times are displayed — business time zone, client's local time zone, or let the client choose. All scheduling data is stored with time zone information by Wix Bookings.
5. **Policies:** enable client self-service cancel and reschedule with a sensible cut-off (e.g., 24 hours) so the calendar stays accurate.
6. **Notifications:** enable Wix Bookings confirmations, reminders and cancellation/reschedule emails to clients and staff.
7. **Double booking:** Wix Bookings prevents double bookings by default, but conflicts can still occur in edge cases and are flagged for manual resolution. Keep the booking window realistic and resolve flagged conflicts promptly. If a custom booking flow is ever built with the Bookings API, query Time Slots V2 availability before creating or rescheduling a booking.
8. Embed the Wix Bookings widget/calendar on `/contact` or a dedicated `/book-a-consultation` page. Keep a link back to the enquiry form for visitors who prefer not to book directly.

### 4.2 Behaviour to verify after setup

- Client sees the intended time zone and confirmation shows the same time.
- Cancellation and rescheduling work from the client link.
- Cancel/reschedule frees the slot.
- Two simultaneous bookings for one slot do not both confirm silently.
- Confirmation, reminder and cancellation emails arrive and are branded.

None of these checks have been run yet.

---

## 5. Scheduled Operations

### 5.1 Native Wix scheduling

Unlike the Wix-managed Headless site (where `jobs.config` is unsupported — see `docs/wix-headless-migration.md`), a native Wix Editor/Studio site supports **Velo Scheduled Jobs** through `backend/jobs.config`. Jobs run server-side with backend privileges, on UTC, within about 5 minutes of the configured time. A site can define up to 20 jobs.

### 5.2 Included job

| Job | Function | Schedule | Purpose |
| --- | --- | --- | --- |
| `cleanupRateLimits` | `/maintenance.js` → `cleanupRateLimits` | `0 * * * *` (hourly at minute 0, UTC) | Delete `BrandzyRateLimits` rows whose `expiresAt` is in the past |

`jobs.config` is provided at `wix-native/velo/backend/jobs.config`. In the Wix editor, add it under **Backend → Add scheduled jobs**; in the Wix IDE, place it at `src/backend/jobs.config`. `functionLocation` is relative to the backend folder. Community reports show editor/IDE path handling can vary, so verify the first run in Wix logs before relying on it.

### 5.3 Security, retries, idempotency, logging

- **Authentication:** scheduled jobs run as backend code; they are not public HTTP endpoints. `cleanupRateLimits` uses `suppressAuth: true` because no member is logged in. Do not create a public endpoint that triggers maintenance.
- **Retry:** the job runs hourly and deletes only expired rows. If a run fails midway, remaining rows are picked up on the next run. Do not schedule overlapping long jobs.
- **Idempotency:** deleting rows that match `expiresAt < now` is safe to repeat. No counters or external side effects.
- **Failure logging:** `console.error` logs only the error name and removed count — no email addresses, message bodies or secrets. Check Wix site monitoring/logs after launch.
- **Monitoring:** review Wix logs after the first scheduled run; if job scheduling is unavailable on the chosen Wix plan/site type, move the cleanup to Wix Automations (not suited) or run it manually from the dashboard. Document the actual result.

### 5.4 Optional follow-up automation

If failed Brevo notifications need retrying, add a job that queries `BrandzyLeads` where `acknowledgementStatus == "failed"` and `createdAt` is within 24 hours, resends with a retry counter, and updates status. This is **not included** — add it only after Brevo is confirmed working; do not build retries on an unverified integration.

---

## 6. Wix Automations plan (native)

If the studio prefers not to use Brevo from Velo, native Wix Automations can cover operational notifications:

| Trigger | Condition | Action |
| --- | --- | --- |
| **CMS → Item added** (`BrandzyLeads`) | `status` is `new` | Send internal email notification to the studio and/or Wix Inbox notification |
| **CMS → Item added** (`BrandzyLeads`) | `consent` is true (transactional acknowledgement only) | Send acknowledgement email to the lead — only if Brevo is not also sending one |
| **Forms → Form submitted** (only if Wix Forms app is used instead of Velo) | Specific form | Notify owner and send acknowledgement |
| **Bookings → Session booked / canceled / rescheduled** | Discovery call service | Native Wix Bookings notifications |
| **CMS → Item updated** (`BrandzyLeads`) | `status` becomes `proposal` | Optional internal task reminder |

Note: Wix consolidated the old "CMS form submitted" trigger into **Item added**; use Item added for CMS-driven forms. Wix Automations settings depend on the site's plan and apps, so verify the specific triggers exist on the chosen site before relying on them.

---

## 7. Deployment prerequisites and gaps

1. A native Wix Studio/Editor site that the studio controls (the existing `ac972c51…` site is Wix-managed Headless and cannot be converted in place).
2. Authenticated Wix access for the agent or owner (Wix CLI login, Wix MCP OAuth, or owner execution in the editor).
3. CMS collections created per `wix-native/cms/collections.md`.
4. Velo files copied into Public/Backend code files (page code attached to its pages).
5. Secrets set in Wix Secrets Manager; Brevo sender verified.
6. Wix Bookings installed and configured; notifications tested.
7. Wix Automations created and tested; no duplicate acknowledgements.
8. Publish, then run the test checklist in §3.4 and §4.2 and record actual results.
