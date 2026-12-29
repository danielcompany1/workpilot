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
- Keep email confirmation enabled. Set the project's Site URL to the production `SITE_URL`, then allow the exact production and local callback URLs ending in `/auth/confirm`.
- In Authentication → Email Templates → Confirm signup, use the subject in `supabase/templates/confirmation.subject` and HTML in `supabase/templates/confirmation.html`. The template uses Supabase's token-hash link so users can verify on another device or browser.
- Set the sender name to `Workpilot` and configure a production SMTP provider with a verified sending domain. Add the provider's SPF and DKIM records before sending production mail.
- Keep email verification enabled before businesses publish their booking pages.

The platform admin page lists the user profiles counted by its Users total. Run `supabase db push` and `supabase functions deploy admin-user-management` to enable account controls. Suspending blocks future sign-ins and, through RLS, blocks access from existing sessions. Deleting an account uses Supabase's irreversible soft-delete mode: sign-in is disabled and business records are retained. A signed-in admin cannot manage their own account or another platform-admin account from this screen. The Jobs page supports free-form job types and has no application-level record cap; `supabase db push` applies its job metadata, status, priority, and API privilege migration.

`SITE_URL` is read by Vite during development and builds. Set it to the local app origin for development and the HTTPS production origin in Vercel. The template loads `workpilot-logo.png` from that same origin.

Deploy the public booking Edge Function and set secrets in the Supabase project, never in Vite environment variables:

```sh
supabase functions deploy finalize-onboarding
supabase functions deploy submit-booking --no-verify-jwt
supabase secrets set RESEND_API_KEY=... EMAIL_FROM='WorkPilot <bookings@example.com>' PUBLIC_APP_URL=https://your-production-domain
```

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to deployed functions. `submit-booking` checks the public business and service, validates E.164 phone numbers, enforces working hours and booking windows, applies an IP rate limit, stores images privately, writes a single tenant booking, creates notification records and sends email / Expo push messages when those providers are configured. The customer acknowledgement email requires a verified Resend sender. Without that secret, the booking is still saved and the web dashboard still updates; the success screen says the email was not sent.

## Deploy the web frontend

Import the repository into Vercel, set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the HTTPS production `SITE_URL` as project environment variables, and deploy. `vercel.json` rewrites client routes to the Vite entry point. Apply the Supabase migration and deploy the Edge Function before sharing a production booking page.

## Administrator provisioning

The `/admin` route only calls the protected `admin_overview()` function. Ordinary accounts cannot grant themselves the administrator role: `platform_role` is not included in the authenticated profile update grant. Provision the first platform administrator from the Supabase SQL editor after their account has been verified:

```sql
update public.profiles
set platform_role = 'admin'
where id = (select id from auth.users where email = 'admin@example.com');
```

Keep this operation restricted to trusted project administrators. The initial web UI currently exposes aggregate platform statistics; business search, suspension, support management and plan editing still need their admin screens.

## Current web scope

Implemented web paths include marketing pages, email/password account flows and recovery, resumable country-aware onboarding, public booking requests, private photo uploads, secure booking status links, provider booking actions, job creation when a booking is accepted, service management, live booking refresh, customer and business record views, payment/expense reporting, and an admin screen for business search, suspension, and country plan pricing/limits. The database migration defines the broader multi-tenant records and RLS boundaries for jobs, quotes, invoices, payments, expenses, team membership, subscriptions and audit logs.

The current UI does not yet implement the full quote-to-invoice workflow, invoice PDFs, payment and expense capture forms, payment provider checkout/webhooks, staff invitation emails/permission editor, plan purchase/renewal, support tools, or every settings edit. These are not simulated in the app. Mobile development remains deferred until the web acceptance checklist below is run against the configured cloud project.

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
