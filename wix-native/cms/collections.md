# Brandzy native Wix CMS collections

These are the CMS collections for the native Wix site. They are **not created yet**: this workspace has no Wix login. Create them in **Wix dashboard → CMS** (or with the Wix Data Collections API once authenticated) before connecting the pages and Velo code.

Collection IDs are exact and must match the Velo code.

---

## 1. `Services`

Dynamic page source for `/services` (catalogue) and `/services/{slug}` (detail). **Permissions:** Read: Anyone · Create/Update/Delete: Admin.

| Field key | Type | Notes |
| --- | --- | --- |
| `slug` | Text (unique) | URL key, e.g. `search-engine-optimization` |
| `num` | Text | `01`–`12` |
| `title` | Text | Full service name |
| `shortTitle` | Text | Menu and label name |
| `group` | Text | `core` or `additional` |
| `status` | Text | `available`, `key_pending`, or `planned` |
| `statusLabel` | Text | `Available`, `Ready · Key Pending`, or `Planned` |
| `featured` | Boolean | Shown in the homepage featured layout |
| `sortOrder` | Number | 1–12 |
| `summary` | Text | One-sentence summary for cards |
| `whatItIs` | Rich Text | What the service is |
| `whoItIsFor` | Rich Text | Bulleted list |
| `problems` | Rich Text | Bulleted list |
| `deliverables` | Rich Text | Bulleted list |
| `process` | Rich Text | Numbered steps with short details |
| `outcomes` | Rich Text | Responsible expected outcomes |
| `limitations` | Rich Text | Limitations and dependencies |
| `ctaLabel` | Text | Enquiry button label |
| `seoTitle` | Text | SEO page title |
| `seoDescription` | Text | Meta description |

**Seed source:** `content/services.json` and `cms/services.csv` (import CSV in Wix CMS → Import from CSV, or seed with the Data Items API). For Rich Text fields, the CSV carries plain text with line breaks; apply bullets/numbering in the CMS editor after import, or bind the fields to text elements on the dynamic page.

**Dynamic page binding:** create one dynamic page at `/services/{slug}` using `Services`, with `slug` as the URL field. Show the status label from `statusLabel`, not a custom colour-only cue.

---

## 2. `Resources`

**Permissions:** Read: Anyone · Create/Update/Delete: Admin.

| Field key | Type | Notes |
| --- | --- | --- |
| `slug` | Text (unique) | `/resources/{slug}` |
| `title` | Text | Guide title |
| `category` | Text | `SEO`, `Branding`, `Strategy` |
| `excerpt` | Text | Short summary |
| `body` | Rich Text | Guide content |
| `coverImage` | Image | Optional |
| `published` | Boolean | Show only when `true` |
| `publishedAt` | Date | Set when published |

**Seed source:** `content/resources.json` (three original guides).

---

## 3. `PortfolioProjects`

**Permissions:** Read: Anyone · Create/Update/Delete: Admin. **No items are seeded.** Publish only real, client-approved projects.

| Field key | Type | Notes |
| --- | --- | --- |
| `slug` | Text (unique) | URL key |
| `title` | Text | Project name |
| `clientLabel` | Text | Named client or sector, only with permission |
| `industry` | Text | Sector |
| `category` | Text | Service category |
| `challenge` | Rich Text | The problem |
| `approach` | Rich Text | What Brandzy did |
| `deliverables` | Rich Text | Tangible outputs |
| `outcomesVerified` | Boolean | Must be checked before any outcome is displayed |
| `outcomes` | Rich Text | Only verified results with period and source |
| `media` | Image | Approved media only |
| `published` | Boolean | Show only when `true` |
| `sortOrder` | Number | Display order |

The `/our-work` page must keep its honest empty state while this collection has no published items.

---

## 4. `Testimonials`

**Permissions:** Read: Anyone · Create/Update/Delete: Admin. **No items are seeded.** Never create placeholder quotes.

| Field key | Type | Notes |
| --- | --- | --- |
| `quote` | Text | Verbatim approved quote |
| `clientName` | Text | As approved by the client |
| `role` | Text | Role and company |
| `projectRef` | Text | Related portfolio slug, optional |
| `approvedForPublic` | Boolean | Must be `true` |
| `published` | Boolean | Show only when both flags are `true` |

---

## 5. `BrandzyLeads`

**Permissions:** Read: Admin · Create/Update/Delete: Admin. Public visitors never read or write this collection directly. The Velo backend writes with `suppressAuth: true` after validation.

| Field key | Type | Notes |
| --- | --- | --- |
| `name` | Text | Validated, 2–100 characters |
| `email` | Text | Normalised lowercase |
| `company` | Text | Optional |
| `websiteUrl` | Text | Optional, normalised http(s) URL |
| `serviceSlug` | Text | One of the 12 slugs or empty |
| `serviceTitle` | Text | Display title |
| `message` | Text | Validated, 10–2000 characters |
| `consent` | Boolean | Must be `true` |
| `consentVersion` | Text | `2026-12-24` |
| `source` | Text | `contact_page` or `service_page` |
| `pageUrl` | Text | Optional page URL |
| `status` | Text | `new`, `contacted`, `qualified`, `proposal`, `won`, `lost`, `spam` |
| `createdAt` | Date | Server timestamp |
| `dedupeKey` | Text | Hash used for the 15-minute duplicate window |
| `acknowledgementStatus` | Text | `pending`, `sent`, `failed`, `skipped_not_configured` |
| `notifyStatus` | Text | Internal notification status |
| `notes` | Rich Text | Internal follow-up notes |

---

## 6. `BrandzyRateLimits`

**Permissions:** Read: Admin · Create/Update/Delete: Admin.

| Field key | Type | Notes |
| --- | --- | --- |
| `key` | Text | `rl_<hash(email)>_<10-minute bucket>` |
| `count` | Number | Enquiries in this window |
| `windowStart` | Date | Window start |
| `expiresAt` | Date | Cleanup target for a scheduled job |

The limiter is best-effort (Wix CMS has no atomic increment). Wix edge protection and the honeypot/timing checks also apply. A scheduled cleanup job is described in `docs/BRANDZY_AUTOMATION_ARCHITECTURE.md`.
