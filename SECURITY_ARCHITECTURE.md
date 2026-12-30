# WorkPilot security architecture

## Current request and trust boundaries

```mermaid
flowchart LR
  Browser[Browser: untrusted client] -->|public anon key + user session| Auth[Supabase Auth]
  Browser -->|PostgREST queries| RLS[Supabase Postgres + RLS]
  Browser -->|private file reads| Storage[Supabase Storage]
  Browser -->|public form| Booking[submit-booking Edge Function]
  Browser -->|authenticated action| Admin[admin / invite / onboarding Edge Functions]
  Booking -->|service-role secret, server-only| RLS
  Admin -->|service-role secret, server-only after user verification| RLS
  RLS --> Audit[Audit log and triggers]
  Browser -->|HTTPS| Vercel[Vercel static React app + security headers]
```

The browser is an untrusted input source. Business IDs, record IDs, role claims, request values, filenames, and UI visibility are not authorization controls. Supabase RLS and server-side Edge Function checks are the security boundaries. The browser receives only the Supabase anon key; service-role credentials are read by Edge Functions from server environment variables.

## Authentication and sessions

- Supabase Auth owns password hashing, verification and password-reset token generation. Repository code does not handle passwords outside the Supabase Auth API.
- Sign-up, login, password reset and email verification are implemented in the SPA. Duplicate signup responses now use generic wording.
- Supabase browser sessions use `sessionStorage`; closing the browser tab ends the local persisted session. This reduces persistence compared with localStorage but does not make tokens inaccessible to same-origin JavaScript.
- The SPA does not implement a server-side session/BFF, so it cannot set an HttpOnly auth cookie. XSS prevention and short session lifetime remain important. A future SSR/BFF migration is required for HttpOnly cookies.
- MFA, password policy details, Auth rate limits, email allowlists, JWT lifetime and refresh-token rotation are Supabase project settings and need an administrator review.

## Authorization and tenant isolation

- Workspace access is based on active `business_members` rows and `has_business_role` checks. Suspended/removed accounts are meant to fail closed.
- Owner/manager operations are guarded by RLS or security-definer functions. Platform administration uses an explicit platform role and active-account check in the hardened RPCs.
- Job assignments now require the assigned Auth user to be an active member of the same business. Assigned booking/job/photo access checks the same condition.
- Quote, invoice and payment links now include `business_id` in their foreign-key validation. Existing invalid historical links are preserved until reviewed.
- Frontend route protection improves UX only; it is not the authorization control.

## Public booking boundary

`submit-booking` is a public Edge Function and uses a server-only service-role client. It validates its schema, limits multipart bodies to 26 MiB, caps files at 5 MiB and five per request, checks image metadata and signatures, applies an 8-request/15-minute per-business/IP database limiter, validates service/schedule details, and uses a database trigger to reject concurrent overlapping active bookings. Public status links use a random-looking SHA-256-derived token; the database stores its hash. The status token has no explicit expiry, so treat it as a bearer secret and do not log it. Vercel's referrer policy is set to `no-referrer` to reduce link leakage.

## Storage and data protection

- Booking and business storage buckets are private in the core migration.
- Uploaded booking filenames are sanitized and prefixed with a random UUID. Authenticated photo access is constrained by business/assignment checks; dashboard previews use 10-minute signed URLs.
- Image signatures are validated for the public booking endpoint. No malware scanning service is configured in this repository.
- Customer contact details and financial records are manager-scoped through RLS. Public booking status responses intentionally expose only status, service, business, reference and preferred time.
- Payment records are manual ledger entries. There is no payment provider checkout/webhook implementation here, so provider signature verification and idempotent webhook processing do not apply yet.

## Errors, logging, and dependencies

- Database and Edge Function failures are mapped to generic client messages. Edge logs use error names/codes and provider status codes rather than raw error bodies or request contents.
- Business/admin operations write audit-log rows. Production alerting, retention, and log access controls are not defined in the repository.
- Frontend dependencies are locked in `package-lock.json`; `npm audit` is clean after targeted updates. Edge dependencies use pinned `npm:` versions, but no Deno lockfile or CI dependency scanning workflow is present.

