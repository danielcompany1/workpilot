# WorkPilot

WorkPilot is a React + Vite web application scaffold for service businesses in the UK, US and Nigeria. The web app uses Supabase Auth, PostgreSQL, Storage, Realtime and Edge Functions. The Expo app is intentionally not started until the web experience has passed its cloud acceptance checks.

## Run the web app

1. Create a Supabase Cloud project.
2. Copy `.env.example` to `.env.local` and enter the project URL and anon key.
3. Install dependencies with `npm install`.
4. Apply the schema migration from the Supabase CLI or Supabase SQL editor.
5. Start the app with `npm run dev`.

The public marketing site loads without cloud credentials. Account access, onboarding, booking pages and dashboard data need a configured Supabase project. When the keys are missing, the app shows setup guidance rather than substituting fake records.

## Supabase Cloud setup

The initial schema is in `supabase/migrations/202612100001_workpilot_core.sql`. Install the Supabase CLI, then run `supabase login`, `supabase link --project-ref YOUR_PROJECT_REF` and `supabase db push`. The migration creates tenant tables, constraints, RLS policies, private Storage buckets, the Free plan seed record and Realtime publication entries.

In Supabase Auth:

- Enable email and password sign-in.
- Keep email confirmation enabled. Set the project's Site URL to the production `SITE_URL`, then allow the exact production and local callback URLs ending in `/auth/confirm` and `/app`.
- In Authentication → Email Templates → Confirm signup, use the subject in `supabase/templates/confirmation.subject` and HTML in `supabase/templates/confirmation.html`. Do the same for Magic link with `supabase/templates/magic_link.html`. Both send a six-digit code, not a link.
- Set the sender name to `Workpilot` and configure a production SMTP provider with a verified sending domain. Add the provider's SPF and DKIM records before sending production mail.
- Keep email verification enabled before businesses publish their booking pages.

The platform admin page lists the user profiles counted by its Users total. Run `supabase db push` and `supabase functions deploy admin-user-management` to enable account controls. Suspending blocks future sign-ins and, through RLS, blocks access from existing sessions. Remove blocks sign-in, clears personal details and keeps business records. Delete pending permanently deletes only an unverified account without a business. Suspended accounts can be reactivated. A signed-in admin cannot manage their own account or another platform-admin account from this screen. The Jobs page supports free-form job types and has no application-level record cap. Migration `202612290003_workpilot_workspace_workflows.sql` safely adds the job fields if they are missing, validates the UI statuses and priorities, grants the existing RLS-protected workspace workflows, adds job save and team lookup functions, and reloads the PostgREST schema cache.

`SITE_URL` is read by Vite during development and builds. Set it to the local app origin for development and the HTTPS production origin in Vercel. The template loads `workpilot-logo.png` from that same origin.

Deploy the public booking Edge Function and set secrets in the Supabase project, never in Vite environment variables:

```sh
supabase functions deploy finalize-onboarding
supabase functions deploy submit-booking --no-verify-jwt
supabase functions deploy invite-business-member
supabase functions deploy admin-user-management
supabase functions deploy job-posts
supabase secrets set RESEND_API_KEY=... EMAIL_FROM='WorkPilot <bookings@example.com>' SITE_URL=https://your-production-domain
```

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to deployed functions. `submit-booking` checks the public business and service, validates E.164 phone numbers, enforces working hours and booking windows, applies an IP rate limit, stores images privately, writes a single tenant booking, creates notification records and sends email / Expo push messages when those providers are configured. The customer acknowledgement email requires a verified Resend sender. Without that secret, the booking is still saved and the web dashboard still updates; the success screen says the email was not sent.

## Deploy the web frontend

Import the repository into Vercel, set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the HTTPS production `SITE_URL` as project environment variables, and deploy. `vercel.json` rewrites client routes to the Vite entry point. Apply the Supabase migration and deploy the Edge Function before sharing a production booking page.

## Administrator provisioning

The `/admin` route calls protected administrator functions. Ordinary accounts cannot grant themselves the administrator role: `platform_role` is not included in the authenticated profile update grant. Provision the first platform administrator from the Supabase SQL editor after their account has been verified:

```sql
update public.profiles
set platform_role = 'admin'
where id = (select id from auth.users where email = 'admin@example.com');
```

Keep this operation restricted to trusted project administrators. The platform admin page includes registered user and business lists, account suspension/removal, business page activation, suspension/archive controls, and country plan pricing.

## Current web scope

Implemented web paths include marketing, features, pricing, Terms and Privacy pages; email/password account flows; resumable onboarding; public booking requests; service management; job create/edit/list; quote, invoice, payment and expense create/edit/view; team details and invitations; owner business profile editing; and platform administration. Tenant reads and writes remain constrained by the existing RLS policies.

Invoice PDFs, payment provider checkout/webhooks, plan purchase/renewal and support tools are not included in the current web scope. Mobile development remains deferred until the web acceptance checklist below is run against the configured cloud project.

## Verification

```sh
npm test
npm run build
```

The current automated unit tests cover phone normalization and UK / US postal formats. Before web acceptance, also run the cloud scenarios manually with two browser sessions and real Supabase credentials:

- Register a UK business, validate a +44 number, and confirm GBP / Europe-London / UK address details.
- Register a US business, validate +1, select a state, ZIP and business time zone, and confirm USD.
- Register a Nigerian business with `08031234567`, confirm `+2348031234567`, choose a state, and confirm NGN / Africa-Lagos.
- Publish each booking page and submit requests from a separate signed-out browser. Include a photo in one request.
- Confirm new requests appear in the signed-in provider dashboard without refresh and the customer receives the secure status email.
- Confirm photo access is private and tenant-isolated, then verify a second business cannot read the first business’s records.
- Check narrow mobile, tablet and desktop layouts.

Push delivery requires a registered Expo device token. The Edge Function reads tokens and preferences from the same Supabase project and sends booking deep links through Expo Push. Expo builds are a later phase and are not included in this web-first repository state.

## Future Expo application

When the web checks pass, add an Expo Router app that points to this same Supabase URL and anon key. It should reuse the existing `profiles`, `business_members`, `bookings`, `jobs`, `customers`, `quotes`, `invoices`, `payments`, `expenses`, `notifications` and `device_tokens` records and policies. Do not create a mobile database. Register Expo push tokens from an authenticated device session and route notification taps using the `bookingId` included by the Edge Function.

## Customer job posts

Customers post at `/post-job` and verify an email code before the job is published. `/jobs` is the public feed and `/my-jobs` is where customers compare offers. Providers use **Nearby jobs** in the dashboard and must switch themselves to Available to get alerts.

Browser roles have no direct access to the job tables. All access goes through the SQL functions in `202612310001_workpilot_job_posts.sql`, and contact details are returned only to the customer and the accepted provider. Alert emails use Supabase Function secrets (`MAIL_PROVIDER`, `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD`). Add a new alert channel by writing rows with that channel to `job_alert_deliveries`.

## Tests

`npm test` runs the unit tests. The database tests need a local PostgreSQL server and create only databases named `wp_test_*`:

```sh
PGHOST=127.0.0.1 PGUSER=postgres bash tests/db/run.sh jobs   # also: accounts, race
```
