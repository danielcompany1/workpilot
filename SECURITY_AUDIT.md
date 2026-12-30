# WorkPilot security audit

**Review date:** 2026-12-29  
**Scope:** Repository review of the Vite/React client, Supabase migrations, four Edge Functions, upload handling, dependency lockfile, and Vercel configuration. No live-site requests or production attacks were made.

## Executive summary

The repository has tenant-aware RLS, server-side validation for public bookings, private Supabase Storage buckets, parameterized Supabase queries, and no unsafe HTML rendering sink found in the frontend scan. The review also found authorization gaps in job assignment policies, cross-business financial foreign keys, a booking overlap race, and privileged database functions that did not check the admin account's active state. Those database fixes are in migration `202612290004_workpilot_security_hardening.sql`; they remain **open until that migration is applied and tested against an isolated Supabase database**.

The frontend and Edge Function code changes add bounded request handling, image signature checks, origin allowlisting, generic error handling, and session storage in place of persistent local storage. The local build and tests pass. The dependency audit now reports zero vulnerabilities.

This review does not certify the live project as production-ready. The remote schema was not inspected or changed, and RLS, Edge Function behavior, browser headers, MFA, and production rate limits have not been integration-tested.

## Findings

### F-01 — A manager could assign a job to a user outside the business

- **Severity:** High
- **Affected code:** `supabase/migrations/202612290002_workpilot_jobs_expansion.sql` (`job_assignments_insert_manager` and `job_assignments_update_manager`); related assigned-job policies in `202612290001_workpilot_admin_users.sql`.
- **Status:** Open — remediation is prepared in migration `202612290004`, but the database has not been updated.
- **Evidence:** The old write policies checked manager role and that the job belonged to the business. They did not require the assigned `user_id` to be an active member of that business. The read policies then used the assignment as access to jobs and bookings.
- **Impact:** A manager able to provide another Auth user UUID could grant that user access to assigned job details and, where a booking was assigned, booking details and photos.
- **Remediation:** The new `is_active_business_member` helper and replacement RLS policies require the assigned account to be active in the same business for reads, inserts, and updates.
- **Verification:** Static migration assertions passed. Cross-account RLS tests have not run against a database.

### F-02 — Financial records could reference records from another business

- **Severity:** High
- **Affected code:** `supabase/migrations/202612100001_workpilot_core.sql` (finance tables and `refresh_invoice_paid_total`).
- **Status:** Open — same-business constraints are prepared but not deployed; old rows still need review.
- **Evidence:** Finance tables had tenant RLS on their own `business_id`, while foreign keys for customer, quote, and invoice IDs checked only globally unique UUIDs. The `SECURITY DEFINER` payment trigger recalculated an invoice identified by UUID without requiring the payment and invoice businesses to match.
- **Impact:** A manager could attach a foreign business's customer or invoice ID to a finance row. A cross-business payment reference could cause a privileged trigger to change another business's invoice payment balance/status.
- **Remediation:** Migration `202612290004` adds composite same-business foreign keys as `NOT VALID` so new or changed rows are checked without deleting or rewriting existing data. It also scopes invoice recalculation by both invoice ID and business ID.
- **Deployment condition:** Run the preflight queries in `SECURE_DEPLOYMENT.md`, inspect any returned rows, and reconcile them with a backup before validating the constraints. No historical finance rows were changed by this patch.
- **Verification:** Static migration assertions passed; database behavior and existing data remain unverified.

### F-03 — Concurrent public booking requests could double-book a time

- **Severity:** High
- **Affected code:** `supabase/functions/submit-booking/index.ts`; booking table in `supabase/migrations/202612100001_workpilot_core.sql`.
- **Status:** Open — database guard is prepared but not deployed.
- **Evidence:** The original Edge Function checked working hours and blocked dates but had no atomic overlap check against existing pending/accepted bookings. Two requests could pass the same checks before either inserted.
- **Impact:** A business could receive overlapping booking requests despite both requests passing the pre-insert checks.
- **Remediation:** The new migration adds and backfills `bookings.ends_at`, then installs a database trigger that serializes writes per business with a transaction advisory lock and rejects overlapping active bookings. The Edge Function also returns a friendly conflict response.
- **Verification:** Static assertions passed. No concurrent database test has been run.

### F-04 — Some platform-admin security-definer operations ignored account suspension

- **Severity:** High
- **Affected code:** `supabase/migrations/202612150002_workpilot_admin_controls.sql` and `202612100001_workpilot_core.sql` (`admin_set_plan_price`).
- **Status:** Open — replacement functions are prepared but not deployed.
- **Evidence:** Business publication, suspension, archive/restore and plan-price functions checked the `platform_role` but not `is_current_user_active()`. A suspended admin with a still-valid access token could call these RPCs.
- **Impact:** A suspended platform-admin account could continue using privileged controls until the underlying Auth session expired.
- **Remediation:** Migration `202612290004` replaces these functions and checks both platform role and active account status before each operation.
- **Verification:** Static migration assertions passed; no live admin/RLS test has run.

### F-05 — Invoice paid totals and payment statuses were writable through the client

- **Severity:** Medium
- **Affected code:** `supabase/migrations/202612290003_workpilot_workspace_workflows.sql` table grants; `src/pages/WorkspacePages.tsx` finance form.
- **Status:** Open — database protection is prepared but not deployed.
- **Evidence:** The migration granted authenticated users broad insert/update access to invoices, and the form exposed `paid`/`part_paid` status choices. Even though the form did not send `amount_paid_minor`, a direct API caller could change that field or set payment-derived status outside the payment trigger.
- **Impact:** A manager could make invoice balances or payment status disagree with recorded payments.
- **Remediation:** The new migration removes table-wide invoice write privileges, grants only editable columns, derives quote/invoice totals from subtotal plus tax, and rejects direct updates to payment-derived invoice fields. The invoice form no longer offers payment-derived states as manual choices.
- **Verification:** UI and migration static tests passed; direct database permission tests remain pending.

### F-06 — Browser auth sessions were stored in persistent local storage

- **Severity:** Medium
- **Affected code:** `src/lib/supabase.ts`.
- **Status:** Open — mitigated, with a remaining architecture limitation.
- **Evidence:** Supabase's browser client used its default persistent local-storage adapter.
- **Impact:** JavaScript running on the origin could read tokens, and tokens persisted after the browser tab closed.
- **Remediation:** The client now uses `sessionStorage` and removes the prior project's default local-storage auth entry when the app initializes. This signs out existing browser sessions once; users need to log in again.
- **Remaining risk:** `sessionStorage` is still readable by same-origin JavaScript. HttpOnly cookies require a server-side auth/BFF or SSR session boundary, which this Vite SPA does not currently have. This change does not claim XSS-proof token storage.

### F-07 — Public upload requests were parsed before a total body limit and trusted declared image types

- **Severity:** Medium
- **Affected code:** `supabase/functions/submit-booking/index.ts`.
- **Status:** Open — code remediation is prepared; Edge Function deployment/type-check is pending.
- **Evidence:** The original function called `request.formData()` before limiting the total request body and checked only `File.type` and individual file size.
- **Impact:** Oversized multipart bodies could consume Edge Function resources, and non-image content could be presented with an allowed MIME value.
- **Remediation:** Multipart input is now read through a 26 MiB byte cap before parsing; each file is limited to 5 MiB; MIME type, extension and JPEG/PNG/WebP signatures are checked; stored names remain random and the bucket is private.
- **Remaining risk:** There is no malware scanner. Supabase's own Edge request cap also needs to be configured consistently with the 26 MiB application cap.

### F-08 — Edge Function CORS was open to every origin and Vercel lacked security headers

- **Severity:** Medium
- **Affected code:** all Edge Functions; `vercel.json`.
- **Status:** Open — configuration is in the repository but has not been deployed/browser-tested.
- **Evidence:** Edge Functions returned `Access-Control-Allow-Origin: *`; Vercel only had an SPA rewrite.
- **Impact:** The wildcard was not an authentication bypass by itself, but it allowed unnecessary browser origins. Missing CSP and referrer controls increased the impact of a frontend injection or leaked URL token.
- **Remediation:** A shared Edge HTTP helper only echoes configured origins from `SITE_URL`/`CORS_ALLOWED_ORIGINS`, and `vercel.json` adds CSP, HSTS, frame protection, nosniff, referrer and permissions policies.
- **Remaining risk:** Confirm the production and preview origins are configured and verify the CSP with browser flows before release.

### F-09 — Raw database errors could reach public users

- **Severity:** Low
- **Affected code:** `supabase/functions/finalize-onboarding/index.ts`, `src/pages/BookingPage.tsx`.
- **Status:** Fixed in code; unit tests cover generic error handling.
- **Evidence:** Onboarding returned `error.message` from a database RPC, and the public booking page rendered database RPC messages directly.
- **Impact:** Database schema, policy, or internal failure details could be disclosed.
- **Remediation:** Onboarding now maps known database codes to user-facing text and uses generic messages for unknown failures; public booking reads and submissions no longer render raw exception details.
- **Verification:** `npm test` includes a check that unknown database errors map to a generic message. Edge behavior awaits deployment.

### F-10 — User deletion and retained business records

- **Severity:** Medium
- **Affected code:** `supabase/functions/admin-user-management/index.ts`.
- **Status:** Standard removal remains reversible at the data layer; unverified account deletion is available only after ownership checks. Edge Function deployment and admin flow test are pending.
- **Evidence:** `businesses.owner_id` references Auth users without `ON DELETE CASCADE`, so deleting an account that owns a workspace must not cascade through business data.
- **Impact:** Unchecked permanent deletion can fail or damage business ownership and linked records.
- **Remediation:** The normal Remove action marks the profile removed and blocks sign-in while retaining records. A separate Delete pending action hard-deletes only an unverified account with no owned workspace; linked-record failures return a friendly message.
- **Verification:** Unit/source checks cover the unverified and no-owned-business guards. No hosted account was modified.

### F-11 — Account switches could reuse stale query cache

- **Severity:** Medium
- **Affected code:** `src/App.tsx`, `src/pages/DashboardPage.tsx`.
- **Status:** Fixed in code; integration test pending.
- **Evidence:** Query cache lifetime was 20 seconds and some keys were business-scoped rather than user-scoped; the app did not clear the cache on sign-out or account change.
- **Impact:** After switching accounts, a stale dashboard view could briefly retain cached data from the prior session.
- **Remediation:** Clear React Query cache when authenticated user ID changes and scope the remembered business selection to the signed-in user.
- **Verification:** Production build passed; no browser account-switch test was run.

### F-12 — Dependency advisories in Zod and Vitest/Tinypool

- **Severity:** Critical (Vitest/Tinypool); High (Zod) before remediation
- **Affected code:** `package.json`, lockfile, Supabase Edge Function Zod imports.
- **Status:** Verified fixed by `npm audit` after targeted upgrades.
- **Evidence:** The registry audit reported Zod `<4.6.6` memory exhaustion, plus critical and moderate advisories in the Vitest/Tinypool tree.
- **Remediation:** Upgraded Zod to 4.6.7 in the frontend and Edge Functions, and Vitest to 5.1.2. No unrelated dependencies were upgraded.
- **Verification:** The previous online `npm audit` returned 0 vulnerabilities; the final cached offline audit also returned 0. The 18 tests and production build passed.

### F-13 — Booking rate-limit keys have no retention cleanup

- **Severity:** Low
- **Affected code:** `supabase/migrations/202612100001_workpilot_core.sql` (`booking_rate_limits` and `check_booking_rate_limit`).
- **Status:** Open.
- **Evidence:** The limiter stores a hashed business/IP key and resets its count after 15 minutes, but the table has no cleanup job. Rotating source IPs can leave old limiter rows behind.
- **Impact:** Over time, automated traffic could grow this operational table. The records are not customer bookings, but cleanup still needs an explicit retention decision.
- **Remediation:** Add an approved retention/cleanup job after deciding the desired audit window. This patch intentionally does not delete even stale limiter rows.
- **Verification:** The new handler still invokes the existing service-role-only limiter; storage growth has not been measured.

### F-14 — The account guard failed open when suspension columns were missing

- **Severity:** Medium
- **Affected code:** `src/App.tsx` (`RequireAuth`).
- **Status:** Fixed in code; database/browser test pending.
- **Evidence:** When the profile query reported the account-control columns were not deployed, the old route guard classified the account as active.
- **Impact:** If the account-management migration was missing or out of sync, a suspended account could enter the frontend instead of being blocked. RLS was intended to provide another boundary, but the frontend route check was unsafe by itself.
- **Remediation:** The guard now shows an unavailable state for every failed profile check and gives no dashboard access until the account can be confirmed active.
- **Verification:** Production build passed; the missing-schema case was not exercised against Supabase.

## OWASP Top 10:2025 review

| Category | Repository evidence and outcome |
| --- | --- |
| A01 Broken Access Control | Confirmed F-01, F-02 and F-04. Fixes prepared in the additive migration; remote verification is outstanding. |
| A02 Security Misconfiguration | Confirmed wildcard CORS and absent Vercel headers (F-08). Repository changes are pending deployment. |
| A03 Software Supply Chain Failures | Confirmed vulnerable Zod and Vitest/Tinypool packages (F-12). Full npm audit is now clean. Edge imports are pinned, but Edge dependency locking and CI automation are not present. |
| A04 Cryptographic Failures | No frontend service-role/database secret was found in tracked source. Booking status tokens are SHA-256 hashed in the database. Browser auth is sessionStorage-backed, not HttpOnly; see F-06. Supabase password hashing and production TLS settings are managed outside this repository and were not verified. |
| A05 Injection | Supabase client query methods and scalar SQL parameters are used. No raw SQL string concatenation or unsafe HTML sink was found in the frontend scan. No live injection tests were performed. |
| A06 Insecure Design | Confirmed booking race and payment-state trust issues (F-03/F-05). Fixes await database deployment and isolated integration tests. |
| A07 Authentication Failures | Supabase Auth handles password hashing and reset tokens. Signup duplicate-account wording is generic now. MFA, auth rate limits and project session-expiry settings require Supabase project configuration and remain unverified. |
| A08 Software or Data Integrity Failures | The old account-removal path could physically delete an Auth user while retaining business data (F-10); it now performs recoverable access removal. Payment provider webhooks are not implemented in this repository. |
| A09 Security Logging and Alerting Failures | Edge error logs no longer include raw exception/provider response bodies. Audit log writes exist for admin and business controls. No alerting, retention or access policy for production logs is visible here. |
| A10 Mishandling of Exceptional Conditions | Raw DB error rendering and a fail-open missing-account-schema path were found. They now use generic messages and fail closed; database/browser verification is pending where applicable. |

## ASVS 5.0 review areas

The code review covered ASVS 5.0 areas for architecture and threat modeling, validation/business logic, browser/frontend security, API services, file handling, authentication/session management, authorization, cryptography, configuration, data protection, and logging/error handling. The most important gaps map to authorization/tenant isolation, atomic booking business logic, session-token handling, and deployment/runtime verification. ASVS conformance is not claimed; a production checklist is in `SECURITY_TESTS.md` and `SECURE_DEPLOYMENT.md`.

References: [OWASP Top 10:2025](https://top10.owasp.org/2025/) · [OWASP ASVS](https://asvs.owasp.org/)

