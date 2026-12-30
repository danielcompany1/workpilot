-- Private idempotency ledger for the post-verification welcome email.
-- This is additive and does not modify existing account or business records.
create table if not exists public.welcome_email_deliveries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null check (status in ('sending', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.welcome_email_deliveries enable row level security;
revoke all on table public.welcome_email_deliveries from public, anon, authenticated;

create or replace function public.claim_workpilot_welcome_email()
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  inserted_rows integer;
  delivery_state text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
  ) then
    raise exception 'Email verification required.' using errcode = '42501';
  end if;

  insert into public.welcome_email_deliveries (user_id, status)
  values (auth.uid(), 'sending')
  on conflict (user_id) do nothing;
  get diagnostics inserted_rows = row_count;
  if inserted_rows = 1 then
    return 'claimed';
  end if;

  select d.status into delivery_state
  from public.welcome_email_deliveries d
  where d.user_id = auth.uid();
  return coalesce(delivery_state, 'failed');
end;
$$;

create or replace function public.finish_workpilot_welcome_email(delivery_status text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  updated_rows integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;
  if delivery_status not in ('sent', 'failed') then
    raise exception 'Invalid delivery state.' using errcode = '22023';
  end if;

  update public.welcome_email_deliveries
  set status = delivery_status,
      sent_at = case when delivery_status = 'sent' then now() else null end
  where user_id = auth.uid() and status = 'sending';
  get diagnostics updated_rows = row_count;
  return updated_rows = 1;
end;
$$;

revoke all on function public.claim_workpilot_welcome_email() from public, anon;
revoke all on function public.finish_workpilot_welcome_email(text) from public, anon;
grant execute on function public.claim_workpilot_welcome_email() to authenticated;
grant execute on function public.finish_workpilot_welcome_email(text) to authenticated;

comment on table public.welcome_email_deliveries is
  'Private one-time claim ledger used by the server to avoid duplicate WorkPilot welcome emails.';

notify pgrst, 'reload schema';
