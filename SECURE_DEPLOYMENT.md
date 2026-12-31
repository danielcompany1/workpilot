# WorkPilot secure deployment

## Required configuration

### Vercel build environment

- `VITE_SUPABASE_URL`: public Supabase project URL.
- `VITE_SUPABASE_ANON_KEY`: public anon/publishable key only.
- `SITE_URL`: canonical HTTPS app origin, for example `https://workpilot-alpha.vercel.app`.

Never set `SUPABASE_SERVICE_ROLE_KEY` or provider secrets as `VITE_*` variables. Vite embeds `VITE_*` values in browser bundles.

### Vercel server environment for email

The `/api/send-welcome-email` Node function needs these Vercel environment variables in Production (and Preview/Development only when those environments should send mail):

- `SUPABASE_URL` and `SUPABASE_ANON_KEY` for validating the verification session. The anon key is publishable, but keep this server copy unprefixed.
- `SITE_URL` set to the exact WorkPilot origin. The endpoint rejects requests from other browser origins.
- `MAIL_PROVIDER=gmail`, `GMAIL_SMTP_HOST=smtp.gmail.com`, `GMAIL_SMTP_PORT=587`, `GMAIL_SMTP_USER`, and `GMAIL_SMTP_APP_PASSWORD`.
- Optional `SUPPORT_EMAIL`; it defaults to `hello@workpilot.app`.

The welcome endpoint uses user-scoped Supabase RPCs and does not need the service-role key. The OTP is sent by Supabase Auth, not by the Vercel mailer.

To enable OTP delivery on the hosted project, open **Authentication → SMTP Settings** and configure Gmail with host `smtp.gmail.com`, port `587` (STARTTLS), the Gmail address and a newly created Google App Password. Set the sender name to **WorkPilot** and use that address as the sender. Open **Authentication → Email → Confirm signup**, set the subject to `Your WorkPilot verification code`, and paste `supabase/templates/confirmation.html`. Confirm email signup and confirmations are enabled, OTP length is `6`, and resend frequency is at least `60` seconds. Local equivalents are in `supabase/config.toml`.

Set the Supabase Auth **Site URL** to the production WorkPilot HTTPS origin and add that origin to the allowed redirect URLs. Include localhost only in development. Signup emails no longer use a callback link; password recovery still uses `SITE_URL`.

To switch only the welcome email adapter to Resend later, set `MAIL_PROVIDER=resend`, then add `RESEND_API_KEY` and `EMAIL_FROM` with a verified sender. Supabase Auth SMTP settings remain separate and must also be changed if OTP delivery is moving to Resend.

### Supabase Edge Function secrets

- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` for the server-side functions. Supabase may inject the first and service-role values; confirm rather than duplicating secrets.
- `SITE_URL`: same canonical HTTPS origin used for email links and provider messages.
- `CORS_ALLOWED_ORIGINS`: comma-separated exact browser origins, including any authorized preview origin. Do not include paths or use `*`.
- `RESEND_API_KEY` and `EMAIL_FROM` for booking notifications.

Keep the service-role key and booking-notification Resend key in Supabase Function secrets. Job alert emails also need `MAIL_PROVIDER`, `GMAIL_SMTP_USER` and `GMAIL_SMTP_APP_PASSWORD` as Supabase Function secrets. Keep the Gmail app password only in Vercel server variables, Supabase Function secrets and Supabase Auth SMTP settings. Never put any of these in source files or Vercel client environment variables. If a mail credential has appeared in a prompt, log, or screenshot, revoke it and create a replacement.

`npm run dev` also serves `/api/send-welcome-email`, using the server values in `.env.local`. Set `SITE_URL=http://localhost:5173` there.

## Database preflight and migration

1. Back up the Supabase database and confirm a staging project is available. Do not remove or rewrite any records as part of this migration.
2. Before applying the migration, inspect existing cross-business finance relationships:

```sql
select q.id, q.business_id, q.customer_id, c.business_id as customer_business_id
from public.quotes q join public.customers c on c.id=q.customer_id
where q.business_id <> c.business_id;

select i.id, i.business_id, i.customer_id, c.business_id as customer_business_id
from public.invoices i join public.customers c on c.id=i.customer_id
where i.business_id <> c.business_id;

select i.id, i.business_id, i.quote_id, q.business_id as quote_business_id
from public.invoices i join public.quotes q on q.id=i.quote_id
where i.business_id <> q.business_id;

select p.id, p.business_id, p.customer_id, c.business_id as customer_business_id
from public.payments p join public.customers c on c.id=p.customer_id
where p.business_id <> c.business_id;

select p.id, p.business_id, p.invoice_id, i.business_id as invoice_business_id
from public.payments p join public.invoices i on i.id=p.invoice_id
where p.business_id <> i.business_id;

select a.id as first_booking, b.id as second_booking, a.business_id,
       a.preferred_at as first_start, b.preferred_at as second_start
from public.bookings a
join public.bookings b on b.business_id=a.business_id and a.id<b.id
left join public.services sa on sa.id=a.service_id and sa.business_id=a.business_id
left join public.services sb on sb.id=b.service_id and sb.business_id=b.business_id
where a.status in ('pending','accepted') and b.status in ('pending','accepted')
  and tstzrange(a.preferred_at,a.preferred_at+make_interval(mins=>coalesce(sa.duration_minutes,60)),'[)')
      && tstzrange(b.preferred_at,b.preferred_at+make_interval(mins=>coalesce(sb.duration_minutes,60)),'[)');
```

3. Review returned records and booking overlaps with the business owner and preserve the backup. The migration does not delete or replace existing records. It adds and backfills `bookings.ends_at` from each booking’s service duration (60 minutes if no service duration is available). Because the new foreign keys are initially `NOT VALID`, future/newly updated rows are checked while historical rows remain intact. Existing booking overlaps are also preserved; resolve the schedule with the business before accepting another overlapping request. After a safe, approved finance reconciliation, validate each constraint:

```sql
alter table public.quotes validate constraint quotes_customer_same_business_fk;
alter table public.invoices validate constraint invoices_customer_same_business_fk;
alter table public.invoices validate constraint invoices_quote_same_business_fk;
alter table public.payments validate constraint payments_customer_same_business_fk;
alter table public.payments validate constraint payments_invoice_same_business_fk;
```

4. Apply migration `supabase/migrations/202612290004_workpilot_security_hardening.sql` to staging, run the integration tests, then apply the same migration through the normal migration process to production. The file ends with `NOTIFY pgrst, 'reload schema'`.
5. Apply `supabase/migrations/202612300001_workpilot_welcome_email_delivery.sql` to staging and production. It creates a private one-row-per-account claim ledger and two user-scoped RPCs. It does not change existing business or account records.

## Deploy Edge Functions and Vercel

1. Set Supabase Function secrets listed above and allow only the production origin plus explicitly needed preview origins.
2. Deploy `submit-booking`, `finalize-onboarding`, `invite-business-member`, `admin-user-management`, and `job-posts` from the repository.
3. Set the Vercel production environment variables above, confirm Supabase Auth Site URL/redirect allowlist contains the production origin, and deploy the app.
4. Verify response headers from Vercel for `/`, `/login`, `/auth/confirm`, `/b/<test-slug>`, and `/app`. Test registration, wrong and expired OTPs, resend cooldown, one welcome email, password recovery, team invite, public booking, booking photo access, and account removal in staging.
5. Confirm admin accounts have MFA configured in Supabase Auth. Repository code does not enforce MFA or inspect the live Auth setting.

## Safe rollback and recovery

- Roll back frontend-only changes through the prior Vercel deployment if the new CSP blocks a required resource. Keep a strict CSP and add only the specific required host.
- Treat the database migration as a roll-forward change. Do not drop policies or constraints to make an error disappear. Preserve the backup, inspect migration logs, and correct the migration or data deliberately.
- The session-storage change signs out existing browser sessions once. Users log in again; no business data is changed.
- Account “Remove” now blocks login and retains the Supabase Auth identity and business records. It does not hard-delete customer or business data.
- Admins can permanently delete an unverified account only when it owns no business. If linked records prevent Auth deletion, the function reports a friendly error and the admin can suspend/remove the account instead.

## Remaining release risks

- RLS isolation, admin RPC checks, payment guards, and booking concurrency are unverified until an isolated Supabase migration/integration run succeeds.
- Existing cross-business finance references need manual review before constraint validation.
- Hosted Supabase Auth SMTP/template settings and Vercel secrets require dashboard configuration and cannot be validated from this repository alone.
- SMTP has no distributed exactly-once acknowledgement. The database claim makes WorkPilot attempt at most one welcome email per account, including when SMTP times out after accepting a message.
- `sessionStorage` remains readable by same-origin JavaScript; a server-side HttpOnly-cookie auth boundary is a future architecture change.
- Supabase Auth MFA/rate-limit/session-expiry settings, Edge request-size ceilings, malware scanning, production log alerting/retention, and deployed headers need project-level verification.
- Do not label the app production-ready until the open high-severity findings in `SECURITY_AUDIT.md` are closed with staging evidence.
