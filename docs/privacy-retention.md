# Brandzy Privacy Retention Schedule (engineering policy draft)

> Not a legal compliance claim. Periods marked *(needs owner/legal approval)*
> require business-owner or legal sign-off under India's DPDP Act or any other
> applicable law before they are treated as final.

| Data category | Why retained | Retention / expiry trigger | Deletion / anonymization | Class | Mirror | Verification |
|---|---|---|---|---|---|---|
| User identity & profile (`users`) | Account operation, FK integrity | Until erasure granted; then immediate anonymization | Email → `erased_user_*@anonymized.local`, name → `DPDP Anonymized User`, password → `REDACTED` | Personal | Firestore `users/{uid}` deleted best-effort | Export shows pseudonym; login fails |
| Sessions (`sessions`) | Security, revocation | Absolute max `SESSION_MAX_AGE_DAYS` (default 7d); pruned on login; deleted on logout/erasure/rotation | Row delete | Security | None | `/me` → 401 `SESSION_REVOKED` |
| Memberships & roles | Tenant access control | Until erasure (sole member) or membership removal | Row delete; shared-org rows retained while others remain | Operational | Firestore memberships | Membership query empty |
| Business profile, facts, corrections, canonical context | Service delivery | Until erasure (sole member) or explicit delete | Row delete | Personal/operational | Firestore `businesses/{id}/context` | Export empty; read-back 404 |
| Campaigns, `campaign_plan_versions`, strategies, assets, calendar, publishing jobs | Service delivery, version history | Until erasure (sole member) or explicit delete | Row delete (versions with campaign) | Operational | None | Export empty; plan history gone |
| Intelligence traces, task results, opportunities, actions, action plans, outcome evaluations | Recommendations, auditability of advice | Until erasure (sole member) or explicit delete | Row delete | Operational | Firestore opportunities mirror | Export empty |
| Mirrored commerce orders (`commerce_orders`, `product_variants`) | Store analytics | Until erasure (sole member) or resync-delete | Row delete; resync never re-adds erased rows unless re-imported | Operational mirror | Shopify provider (source of truth; deletion requested at source on disconnect where supported) | Export empty |
| Products, product imports | Catalogue operation | Until erasure (sole member) or product delete | Row delete | Operational | None | Catalogue read-back empty |
| Consent records (`consent_records`) | Proof of consent/withdrawal *(retain 3 years after withdrawal — needs owner/legal approval)* | Withdrawn state kept; never deleted on erasure | `is_granted=0, withdrawn_at` set; no PII added | Security/legal | None | Consent list shows withdrawn |
| Data-subject requests | Request lifecycle proof | Completed rows kept *(needs owner/legal approval)* | Status `completed`, `resolved_at` set | Security/legal | None | DSR read-back |
| Financial records (`billing_orders`, `payment_transactions`, `subscriptions`, `gateway_refunds`) | Tax/accounting/chargeback evidence *(retain per statutory period — needs owner/legal approval)* | Never deleted by erasure; minimized in export (no signatures/secrets) | Retained | Financial | Razorpay/Stripe provider records (provider retention applies) | Export metadata lists exception |
| Audit & telemetry (`audit_logs`, `webhook_events`, `platform_events`, `background_jobs`) | Fraud, dispute, incident investigation *(retain 1–3 years — needs owner/legal approval)* | Never deleted by erasure; erasure itself is logged without PII | Retained minimized | Security | Firestore audit mirror (append-only) | Audit query returns erasure entry |
| Integrations & credentials | Connection operation | Until erasure (sole member) or disconnect | Row delete; encrypted secret destroyed with row | Secret/operational | Provider OAuth grant (revoke at provider) | Integration list empty |
| Early-access leads | Marketing follow-up | Until opt-out/erasure or 12 months *(needs owner/legal approval)* | Row delete | Personal | Firestore leads | Lead query empty |
| Telemetry aggregates | Reliability | Rolling window per telemetry policy | Aggregated, no PII | Operational | None | — |

## Erasure rules

1. Erasure is authorized for the subject or an owner/admin; others get an error, never another user's data.
2. Sole-member organizations: user-level + org-operational + mirror deletion in one SQLite transaction; financial/audit/security rows retained minimized.
3. Shared organizations: only user-level rows are removed; shared operational data is retained and reported in `retainedUnderPolicy`.
4. Firestore unconfigured → `externalDeletion: 'skipped_unconfigured'`; configured but failing → DSR stays `in_review` with a queued `privacy_external_erasure` retry job (never claimed complete).
5. Retries are idempotent: completed requests return `idempotent: true` without duplicate work.
6. No secrets, tokens, or PII in audit logs: only stable IDs and policy flags.
