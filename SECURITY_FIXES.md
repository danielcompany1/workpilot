# WorkPilot security fixes

## Implemented in this repository

- Added `supabase/migrations/202612290004_workpilot_security_hardening.sql`:
  - Requires active same-business membership for job assignments and assigned booking/job/photo reads.
  - Adds same-business composite foreign keys for finance links using `NOT VALID`, preserving existing rows while enforcing new or changed rows.
  - Scopes invoice payment recalculation by business and protects derived paid totals and payment states from client writes.
  - Derives quote/invoice totals from subtotal and tax on the database side.
  - Serializes active booking writes and rejects overlapping time ranges.
  - Requires current active platform-admin status for business controls and plan-price changes.
  - Ends with `NOTIFY pgrst, 'reload schema'`.
- Added shared Edge Function HTTP utilities for bounded JSON/multipart bodies and configured-origin CORS.
- Refactored public booking submission to enforce a total body cap, file size/type/extension/signature checks, and generic logging. Idempotency retries are checked against the request email.
- Changed onboarding and public booking error responses to avoid returning raw database messages.
- Changed account removal to suspend and ban sign-in while preserving the Auth identity and business data.
- Changed browser auth storage from `localStorage` to `sessionStorage`, cleared the old default Supabase local-storage entry, and clear React Query cache when the signed-in account changes.
- Changed the protected route guard to fail closed whenever account-suspension state cannot be loaded.
- Added production response headers to `vercel.json`.
- Removed a signup error message that directly confirmed an existing email.
- Upgraded Zod to 4.6.7 and Vitest to 5.1.2 after the audit identified applicable advisories.
- Removed unused `react-hook-form` after confirming there were no imports.
- Added friendly error and static migration security tests.

## Deployment-dependent fixes

The database migration and Edge Function changes are not active in Supabase until deployed. Do not treat F-01 through F-05 as closed in production before migration `202612290004` succeeds and the tests in `SECURITY_TESTS.md` pass. Existing cross-business finance links are not modified automatically; review them with a backup before validating the new constraints.

## Files changed

- `src/App.tsx`
- `src/lib/supabase.ts`
- `src/lib/validation.test.ts`
- `src/pages/AuthPage.tsx`
- `src/pages/BookingPage.tsx`
- `src/pages/DashboardPage.tsx`
- `src/pages/WorkspacePages.tsx`
- `supabase/functions/_shared/http.ts`
- `supabase/functions/admin-user-management/index.ts`
- `supabase/functions/finalize-onboarding/index.ts`
- `supabase/functions/invite-business-member/index.ts`
- `supabase/functions/submit-booking/index.ts`
- `supabase/migrations/202612290004_workpilot_security_hardening.sql`
- `tests/security-migration.test.ts`
- `package.json` and `package-lock.json`
- `vercel.json`
- `SECURITY_AUDIT.md`, `SECURITY_FIXES.md`, `SECURITY_ARCHITECTURE.md`, `SECURITY_TESTS.md`, `SECURE_DEPLOYMENT.md`

## Current security state

The 18 local frontend tests, TypeScript/Vite production build, cached offline dependency audit (0 findings), and whitespace checks pass. Database and Edge Function changes still require deployment and isolated integration tests. The SPA still uses JavaScript-readable sessionStorage; an HttpOnly session requires a server-side auth boundary. MFA, Supabase Auth rate limits, log retention/alerting, and deployed header behavior require project-level review.

