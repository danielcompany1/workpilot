-- WorkPilot initial multi-tenant schema. Apply with `supabase db push`.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists btree_gist with schema extensions;

create type public.country_code as enum ('GB','US','NG');
create type public.business_role as enum ('owner','manager','staff');
create type public.booking_status as enum ('pending','accepted','declined','completed','cancelled');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  country_code public.country_code not null default 'GB',
  onboarding_draft jsonb not null default '{}'::jsonb,
  onboarding_complete boolean not null default false,
  platform_role text not null default 'user' check (platform_role in ('user','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
create function public.create_profile_for_auth_user() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  insert into public.profiles(id,full_name,country_code) values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),coalesce((new.raw_user_meta_data->>'country_code')::public.country_code,'GB')) on conflict(id) do nothing;
  return new;
end $$;
create trigger auth_user_profile after insert on auth.users for each row execute function public.create_profile_for_auth_user();
create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category text not null,
  description text,
  email text,
  phone text,
  country_code public.country_code not null,
  service_model text not null check (service_model in ('travel','visit','both')),
  address_line1 text not null default '',
  address_line2 text,
  area text,
  city text not null default '',
  region text not null default '',
  postal_code text,
  lga text,
  service_areas text[] not null default '{}',
  logo_path text,
  is_published boolean not null default false,
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index businesses_owner_idx on public.businesses(owner_id);
create trigger businesses_updated_at before update on public.businesses for each row execute function public.set_updated_at();

create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.business_role not null default 'staff',
  permissions jsonb not null default '{}'::jsonb,
  invited_email text,
  invite_status text not null default 'active' check (invite_status in ('pending','active','revoked')),
  created_at timestamptz not null default now(),
  unique(business_id,user_id)
);
create index business_members_user_idx on public.business_members(user_id,business_id);

create function public.add_business_owner_member() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin insert into public.business_members(business_id,user_id,role) values(new.id,new.owner_id,'owner') on conflict(business_id,user_id) do nothing; return new; end $$;
create trigger businesses_owner_member after insert on public.businesses for each row execute function public.add_business_owner_member();

create function public.is_business_member(target_business uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.business_members m join public.businesses b on b.id=m.business_id where m.business_id=target_business and m.user_id=auth.uid() and m.invite_status='active' and not b.is_suspended)
$$;
create function public.has_business_role(target_business uuid, allowed public.business_role[]) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.business_members m join public.businesses b on b.id=m.business_id where m.business_id=target_business and m.user_id=auth.uid() and m.invite_status='active' and m.role=any(allowed) and not b.is_suspended)
$$;
create function public.is_current_user_email_verified() returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
$$;

create table public.business_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  currency text not null check (currency in ('GBP','USD','NGN')),
  timezone text not null,
  date_format text not null default 'DD/MM/YYYY',
  number_format text not null default 'en-GB',
  phone_country_code text not null,
  tax_enabled boolean not null default false,
  tax_label text,
  tax_rate numeric(7,4),
  tax_registration_number text,
  booking_notice_hours integer not null default 2 check (booking_notice_hours>=0),
  booking_horizon_days integer not null default 90 check (booking_horizon_days between 1 and 730),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger business_settings_updated_at before update on public.business_settings for each row execute function public.set_updated_at();

create table public.services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check(length(trim(name)) between 2 and 120),
  description text,
  price_type text not null check (price_type in ('fixed','from','quote')),
  price_minor bigint check (price_minor is null or price_minor>=0),
  duration_minutes integer not null check(duration_minutes between 5 and 1440),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((price_type='quote' and price_minor is null) or (price_type in ('fixed','from') and price_minor is not null))
);
create index services_business_idx on public.services(business_id,is_active);
create trigger services_updated_at before update on public.services for each row execute function public.set_updated_at();

create table public.business_hours (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  day_of_week smallint not null check(day_of_week between 0 and 6),
  is_open boolean not null default false,
  open_time time,
  close_time time,
  break_start time,
  break_end time,
  buffer_minutes integer not null default 0 check(buffer_minutes between 0 and 240),
  unique(business_id,day_of_week),
  check ((is_open=false) or (open_time is not null and close_time is not null and open_time<close_time)),
  check ((break_start is null and break_end is null) or (break_start is not null and break_end is not null and break_start<break_end))
);
create table public.blocked_dates (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  starts_at timestamptz not null, ends_at timestamptz not null, reason text, created_at timestamptz not null default now(), check(starts_at<ends_at)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  email text not null,
  phone text not null,
  country_code public.country_code,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id,email)
);
create index customers_business_idx on public.customers(business_id,created_at desc);
create trigger customers_updated_at before update on public.customers for each row execute function public.set_updated_at();

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  service_id uuid references public.services(id) on delete set null,
  reference text not null unique,
  idempotency_key uuid not null,
  status_token_hash text not null,
  acknowledgement_sent boolean not null default false,
  customer_name text not null,
  customer_email text not null,
  customer_phone text not null,
  customer_country public.country_code not null,
  service_name text not null,
  service_address text,
  notes text,
  preferred_at timestamptz not null,
  status public.booking_status not null default 'pending',
  assigned_to uuid references auth.users(id) on delete set null,
  internal_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id,idempotency_key)
);
create index bookings_business_created_idx on public.bookings(business_id,created_at desc);
create index bookings_business_preferred_idx on public.bookings(business_id,preferred_at);
create trigger bookings_updated_at before update on public.bookings for each row execute function public.set_updated_at();

create table public.booking_photos (
  id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  storage_path text not null, mime_type text not null, file_size bigint not null check(file_size between 1 and 5242880),
  created_at timestamptz not null default now()
);
create table public.booking_proposals (
  id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  proposed_at timestamptz not null, message text, status text not null default 'pending' check(status in ('pending','accepted','declined','expired')),
  created_by uuid references auth.users(id), created_at timestamptz not null default now()
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  booking_id uuid unique references public.bookings(id) on delete set null, customer_id uuid references public.customers(id) on delete set null,
  service_id uuid references public.services(id) on delete set null, title text not null, status text not null default 'scheduled' check(status in ('scheduled','in_progress','completed','cancelled')),
  starts_at timestamptz not null, ends_at timestamptz not null, service_address text, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), check(starts_at<ends_at)
);
create index jobs_business_start_idx on public.jobs(business_id,starts_at);
create trigger jobs_updated_at before update on public.jobs for each row execute function public.set_updated_at();
create table public.job_assignments (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  starts_at timestamptz not null, ends_at timestamptz not null, created_at timestamptz not null default now(), check(starts_at<ends_at),
  exclude using gist (user_id with =, tstzrange(starts_at,ends_at,'[)') with &&)
);
create function public.sync_job_from_booking_status() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare job_duration integer;
begin
  if old.status is not distinct from new.status then return new; end if;
  if new.status='accepted' then
    select duration_minutes into job_duration from public.services where id=new.service_id;
    insert into public.jobs(business_id,booking_id,customer_id,service_id,title,status,starts_at,ends_at,service_address,notes)
    values(new.business_id,new.id,new.customer_id,new.service_id,new.service_name,'scheduled',new.preferred_at,new.preferred_at+make_interval(mins=>coalesce(job_duration,60)),new.service_address,new.notes)
    on conflict(booking_id) do update set status='scheduled',starts_at=excluded.starts_at,ends_at=excluded.ends_at,service_address=excluded.service_address;
  elsif new.status='completed' then
    update public.jobs set status='completed' where booking_id=new.id;
  elsif new.status in ('declined','cancelled') then
    update public.jobs set status='cancelled' where booking_id=new.id and status<>'completed';
  end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(new.business_id,auth.uid(),'booking.status.changed','booking',new.id,jsonb_build_object('from',old.status,'to',new.status));
  return new;
end $$;
create trigger booking_status_job_sync after update of status on public.bookings for each row execute function public.sync_job_from_booking_status();

create table public.quotes (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null, number text not null, status text not null default 'draft' check(status in ('draft','sent','accepted','declined','expired','converted')),
  currency text not null check(currency in ('GBP','USD','NGN')), subtotal_minor bigint not null default 0, tax_minor bigint not null default 0, total_minor bigint not null default 0,
  valid_until date, notes text, created_by uuid references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(business_id,number)
);
create table public.quote_items (
  id uuid primary key default gen_random_uuid(), quote_id uuid not null references public.quotes(id) on delete cascade,
  description text not null, quantity numeric(12,3) not null default 1 check(quantity>0), unit_amount_minor bigint not null check(unit_amount_minor>=0), total_minor bigint not null check(total_minor>=0)
);
create trigger quotes_updated_at before update on public.quotes for each row execute function public.set_updated_at();
create table public.invoices (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null, quote_id uuid references public.quotes(id) on delete set null,
  number text not null, status text not null default 'draft' check(status in ('draft','sent','part_paid','paid','overdue','void')),
  currency text not null check(currency in ('GBP','USD','NGN')), subtotal_minor bigint not null default 0, tax_minor bigint not null default 0,total_minor bigint not null default 0, amount_paid_minor bigint not null default 0,
  issued_at date, due_at date, notes text, pdf_path text, created_by uuid references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(business_id,number), check(amount_paid_minor<=total_minor)
);
create table public.invoice_items (
  id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null, quantity numeric(12,3) not null default 1 check(quantity>0), unit_amount_minor bigint not null check(unit_amount_minor>=0), total_minor bigint not null check(total_minor>=0)
);
create trigger invoices_updated_at before update on public.invoices for each row execute function public.set_updated_at();
create table public.payments (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete set null, customer_id uuid references public.customers(id) on delete set null,
  amount_minor bigint not null check(amount_minor>0), currency text not null check(currency in ('GBP','USD','NGN')),
  method text not null check(method in ('cash','bank_transfer','card_elsewhere','stripe','paystack','flutterwave','other')),
  status text not null default 'received' check(status in ('pending','received','refunded','failed')), reference text,
  received_at timestamptz not null default now(), notes text, created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create function public.refresh_invoice_paid_total() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare affected uuid; paid_total bigint; invoice_total bigint; current_status text;
begin
  if tg_op in ('UPDATE','DELETE') and old.invoice_id is not null then
    affected:=old.invoice_id;
    select coalesce(sum(amount_minor),0) into paid_total from public.payments where invoice_id=affected and status='received';
    select total_minor,status into invoice_total,current_status from public.invoices where id=affected;
    if found then update public.invoices set amount_paid_minor=paid_total,status=case when invoice_total>0 and paid_total>=invoice_total then 'paid' when paid_total>0 then 'part_paid' when current_status in ('paid','part_paid') then 'sent' else current_status end where id=affected; end if;
  end if;
  if tg_op in ('INSERT','UPDATE') and new.invoice_id is not null then
    affected:=new.invoice_id;
    select coalesce(sum(amount_minor),0) into paid_total from public.payments where invoice_id=affected and status='received';
    select total_minor,status into invoice_total,current_status from public.invoices where id=affected;
    if found then update public.invoices set amount_paid_minor=paid_total,status=case when invoice_total>0 and paid_total>=invoice_total then 'paid' when paid_total>0 then 'part_paid' when current_status in ('paid','part_paid') then 'sent' else current_status end where id=affected; end if;
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
create trigger payments_refresh_invoice after insert or update or delete on public.payments for each row execute function public.refresh_invoice_paid_total();
create table public.expenses (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  category text not null, description text not null, amount_minor bigint not null check(amount_minor>=0), currency text not null check(currency in ('GBP','USD','NGN')),
  spent_on date not null, receipt_path text, created_by uuid references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger expenses_updated_at before update on public.expenses for each row execute function public.set_updated_at();

create table public.notifications (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade, type text not null, title text not null, body text not null,
  entity_type text, entity_id uuid, deep_link text, is_read boolean not null default false, created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id,business_id,created_at desc);
create table public.device_tokens (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade, expo_push_token text not null unique,
  platform text not null check(platform in ('ios','android')), device_name text, notifications_enabled boolean not null default true,
  last_seen_at timestamptz not null default now(), created_at timestamptz not null default now()
);
create table public.notification_preferences (
  user_id uuid not null references auth.users(id) on delete cascade, business_id uuid not null references public.businesses(id) on delete cascade,
  email_enabled boolean not null default true, push_enabled boolean not null default true, booking_updates boolean not null default true,
  invoice_updates boolean not null default true, created_at timestamptz not null default now(), primary key(user_id,business_id)
);

create table public.plans (
  id uuid primary key default gen_random_uuid(), code text not null unique, name text not null, description text,
  features jsonb not null default '{}'::jsonb, is_active boolean not null default true, display_order smallint not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.plan_prices (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references public.plans(id) on delete cascade,
  country_code public.country_code not null, currency text not null check(currency in ('GBP','USD','NGN')),
  monthly_minor bigint not null default 0 check(monthly_minor>=0), yearly_minor bigint not null default 0 check(yearly_minor>=0),
  booking_limit integer check(booking_limit is null or booking_limit>=0), customer_limit integer check(customer_limit is null or customer_limit>=0), staff_limit integer check(staff_limit is null or staff_limit>=0), unique(plan_id,country_code)
);
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(), business_id uuid not null unique references public.businesses(id) on delete cascade,
  plan_id uuid not null references public.plans(id), status text not null default 'trialing' check(status in ('trialing','active','past_due','cancelled','expired')),
  billing_interval text not null default 'month' check(billing_interval in ('month','year')), current_period_start timestamptz, current_period_end timestamptz,
  cancel_at_period_end boolean not null default false, provider text check(provider in ('stripe','paystack','flutterwave','manual')),
  provider_customer_id text, provider_subscription_id text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null, amount_minor bigint not null check(amount_minor>=0), currency text not null,
  provider text not null, provider_reference text unique, status text not null, paid_at timestamptz, created_at timestamptz not null default now()
);
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(), business_id uuid references public.businesses(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null, action text not null, entity_type text, entity_id uuid, metadata jsonb not null default '{}'::jsonb,
  ip_address inet, created_at timestamptz not null default now()
);
create index audit_logs_business_idx on public.audit_logs(business_id,created_at desc);
create table public.booking_rate_limits (
  key text primary key, window_start timestamptz not null, request_count integer not null default 0
);

-- Tenant-safe security-definer audit/notification helpers.
create function public.notify_new_booking() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  insert into public.notifications(business_id,user_id,type,title,body,entity_type,entity_id,deep_link)
  select new.business_id,m.user_id,'booking.created','New booking request',new.customer_name||' requested '||new.service_name||'.','booking',new.id,'/app/bookings'
  from public.business_members m where m.business_id=new.business_id and m.invite_status='active' and m.role in ('owner','manager');
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(new.business_id,null,'booking.created','booking',new.id,jsonb_build_object('reference',new.reference));
  return new;
end $$;
create trigger booking_created_side_effects after insert on public.bookings for each row execute function public.notify_new_booking();

create function public.get_public_booking_page(business_slug text) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'business',jsonb_build_object('id',b.id,'name',b.name,'slug',b.slug,'country_code',b.country_code,'category',b.category,'description',b.description,'phone',b.phone,'service_model',b.service_model,'currency',s.currency,'timezone',s.timezone),
    'services',coalesce((select jsonb_agg(jsonb_build_object('id',sv.id,'business_id',sv.business_id,'name',sv.name,'description',sv.description,'price_type',sv.price_type,'price_minor',sv.price_minor,'duration_minutes',sv.duration_minutes) order by sv.name) from public.services sv where sv.business_id=b.id and sv.is_active), '[]'::jsonb)
  ) from public.businesses b join public.business_settings s on s.business_id=b.id
  where b.slug=business_slug and b.is_published and not b.is_suspended
$$;
create function public.get_public_booking_status(status_token text) returns jsonb language sql stable security definer set search_path=public,extensions,pg_temp as $$
  select jsonb_build_object('reference',bk.reference,'status',bk.status,'business_name',b.name,'service_name',bk.service_name,'preferred_at',bk.preferred_at)
  from public.bookings bk join public.businesses b on b.id=bk.business_id
  where bk.status_token_hash=encode(extensions.digest(status_token,'sha256'),'hex')
$$;

create function public.finalize_onboarding(payload jsonb) returns jsonb language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare uid uuid:=auth.uid(); b_id uuid; base_slug text; chosen_slug text; attempt int:=0; item jsonb; day_item jsonb; currency_code text; country public.country_code;
begin
  if uid is null then raise exception 'You must be signed in to complete setup.' using errcode='28000'; end if;
  if jsonb_typeof(payload->'business')<>'object' or jsonb_typeof(payload->'services')<>'array' or jsonb_array_length(payload->'services')<1 then raise exception 'Complete your business details and add at least one service.'; end if;
  country:=(payload->'business'->>'country_code')::public.country_code;
  if coalesce((payload->>'publish')::boolean,false) and not public.is_current_user_email_verified() then raise exception 'Verify your email address before publishing your booking page.' using errcode='42501'; end if;
  if (select count(*) from public.businesses where owner_id=uid)=0 then
    base_slug:=trim(both '-' from regexp_replace(lower(coalesce(payload->'business'->>'name','my-business')),'[^a-z0-9]+','-','g'));
    if base_slug='' then base_slug:='my-business'; end if;
    chosen_slug:=left(base_slug,50);
    while exists(select 1 from public.businesses where slug=chosen_slug) loop attempt:=attempt+1; chosen_slug:=left(base_slug,42)||'-'||substr(encode(extensions.gen_random_bytes(4),'hex'),1,6); if attempt>12 then raise exception 'Could not create a unique booking link. Try a different business name.'; end if; end loop;
    currency_code:=payload->'settings'->>'currency';
    if currency_code not in ('GBP','USD','NGN') then raise exception 'Choose a supported currency.'; end if;
    if nullif(payload->'settings'->>'timezone','') is null then raise exception 'Enter your business time zone.'; end if;
    perform now() at time zone (payload->'settings'->>'timezone');
    insert into public.businesses(owner_id,name,slug,category,description,email,phone,country_code,service_model,address_line1,address_line2,area,city,region,postal_code,lga,service_areas,is_published)
    values(uid,trim(payload->'business'->>'name'),chosen_slug,trim(payload->'business'->>'category'),nullif(payload->'business'->>'description',''),nullif(payload->'business'->>'email',''),nullif(payload->'business'->>'phone',''),country,coalesce(payload->'business'->>'service_model','both'),coalesce(payload->'address'->>'line1',''),nullif(payload->'address'->>'line2',''),nullif(payload->'address'->>'area',''),coalesce(payload->'address'->>'city',''),coalesce(payload->'address'->>'region',''),nullif(payload->'address'->>'postal_code',''),nullif(payload->'address'->>'lga',''),array(select jsonb_array_elements_text(coalesce(payload->'address'->'service_areas','[]'::jsonb))),coalesce((payload->>'publish')::boolean,false)) returning id into b_id;
    insert into public.business_settings(business_id,currency,timezone,date_format,number_format,phone_country_code)
    values(b_id,currency_code,payload->'settings'->>'timezone',coalesce(payload->'settings'->>'date_format','DD/MM/YYYY'),case country when 'GB' then 'en-GB' when 'US' then 'en-US' else 'en-NG' end,case country when 'GB' then '+44' when 'US' then '+1' else '+234' end);
    for item in select * from jsonb_array_elements(payload->'services') loop
      insert into public.services(business_id,name,description,price_type,price_minor,duration_minutes)
      values(b_id,trim(item->>'name'),nullif(item->>'description',''),item->>'price_type',nullif(item->>'price_minor','null')::bigint,(item->>'duration_minutes')::integer);
    end loop;
    for day_item in select * from jsonb_array_elements(payload->'hours') loop
      insert into public.business_hours(business_id,day_of_week,is_open,open_time,close_time,break_start,break_end,buffer_minutes)
      values(b_id,(day_item->>'day_of_week')::smallint,(day_item->>'is_open')::boolean,(day_item->>'open_time')::time,(day_item->>'close_time')::time,nullif(day_item->>'break_start','null')::time,nullif(day_item->>'break_end','null')::time,coalesce((day_item->>'buffer_minutes')::integer,0));
    end loop;
    insert into public.subscriptions(business_id,plan_id,status)
    select b_id,id,'active' from public.plans where code='free';
    update public.profiles set onboarding_complete=true,onboarding_draft='{}'::jsonb,full_name=coalesce(nullif(full_name,''),(select raw_user_meta_data->>'full_name' from auth.users where id=uid)) where id=uid;
  else
    select id,slug into b_id,chosen_slug from public.businesses where owner_id=uid order by created_at limit 1;
  end if;
  return jsonb_build_object('id',b_id,'slug',chosen_slug);
end $$;

create function public.check_booking_rate_limit(p_key text) returns boolean language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare allowed boolean;
begin
  insert into public.booking_rate_limits(key,window_start,request_count) values(p_key,now(),1)
  on conflict(key) do update set window_start=case when public.booking_rate_limits.window_start<now()-interval '15 minutes' then now() else public.booking_rate_limits.window_start end,
  request_count=case when public.booking_rate_limits.window_start<now()-interval '15 minutes' then 1 else public.booking_rate_limits.request_count+1 end;
  select request_count<=8 into allowed from public.booking_rate_limits where key=p_key;
  return allowed;
end $$;

create function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then raise exception 'Administrator access is required.' using errcode='42501'; end if;
  select jsonb_build_object('businesses',(select count(*) from public.businesses),'users',(select count(*) from public.profiles),'active_subscriptions',(select count(*) from public.subscriptions where status='active'),'pending_bookings',(select count(*) from public.bookings where status='pending')) into result;
  return result;
end $$;
create function public.admin_list_businesses(search_term text default null) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then raise exception 'Administrator access is required.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(business_rows)), '[]'::jsonb) into result from (
    select b.id,b.name,b.slug,b.country_code,b.category,b.is_published,b.is_suspended,b.created_at,u.email as owner_email,p.name as plan_name,s.status as subscription_status
    from public.businesses b join auth.users u on u.id=b.owner_id
    left join public.subscriptions s on s.business_id=b.id left join public.plans p on p.id=s.plan_id
    where nullif(trim(search_term),'') is null or b.name ilike '%'||trim(search_term)||'%' or b.slug ilike '%'||trim(search_term)||'%' or u.email ilike '%'||trim(search_term)||'%'
    order by b.created_at desc limit 200
  ) business_rows;
  return result;
end $$;
create function public.admin_set_business_suspension(target_business uuid, suspended boolean) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then raise exception 'Administrator access is required.' using errcode='42501'; end if;
  update public.businesses set is_suspended=suspended where id=target_business;
  if not found then raise exception 'Business was not found.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata) values(target_business,auth.uid(),case when suspended then 'business.suspended' else 'business.reactivated' end,'business',target_business,jsonb_build_object('is_suspended',suspended));
end $$;
create function public.admin_set_plan_price(plan_code text,target_country public.country_code,monthly_minor bigint,yearly_minor bigint,booking_limit integer,customer_limit integer,staff_limit integer) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare target_plan uuid;expected_currency text;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then raise exception 'Administrator access is required.' using errcode='42501'; end if;
  expected_currency:=case target_country when 'GB' then 'GBP' when 'US' then 'USD' else 'NGN' end;
  if monthly_minor<0 or yearly_minor<0 then raise exception 'Plan prices cannot be negative.'; end if;
  select id into target_plan from public.plans where code=plan_code and is_active;
  if target_plan is null then raise exception 'Active plan was not found.'; end if;
  insert into public.plan_prices(plan_id,country_code,currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit)
  values(target_plan,target_country,expected_currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit)
  on conflict(plan_id,country_code) do update set currency=excluded.currency,monthly_minor=excluded.monthly_minor,yearly_minor=excluded.yearly_minor,booking_limit=excluded.booking_limit,customer_limit=excluded.customer_limit,staff_limit=excluded.staff_limit;
  insert into public.audit_logs(actor_id,action,entity_type,metadata) values(auth.uid(),'plan.price.updated','plan',jsonb_build_object('plan_code',plan_code,'country',target_country,'monthly_minor',monthly_minor,'yearly_minor',yearly_minor));
end $$;

-- Role-safe access policies. Browser writes are constrained by membership; public bookings use Edge Functions only.
alter table public.profiles enable row level security;
create policy profiles_read_self on public.profiles for select to authenticated using(id=auth.uid());
create policy profiles_update_self on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());

alter table public.businesses enable row level security;
create policy businesses_read_member on public.businesses for select to authenticated using(public.is_business_member(id));
create policy businesses_insert_owner on public.businesses for insert to authenticated with check(owner_id=auth.uid());
create policy businesses_update_manager on public.businesses for update to authenticated using(public.has_business_role(id,array['owner','manager']::public.business_role[])) with check(public.has_business_role(id,array['owner','manager']::public.business_role[]) and (not is_published or public.is_current_user_email_verified()));
create policy business_settings_read_member on public.business_settings for select to authenticated using(public.is_business_member(business_id));

alter table public.business_members enable row level security;
create policy members_read_member on public.business_members for select to authenticated using(public.is_business_member(business_id));
create policy members_owner_manage on public.business_members for all to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[])) with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));

do $$ declare tab text; begin
  foreach tab in array array['business_settings','services','business_hours','blocked_dates','customers','bookings','booking_photos','booking_proposals','jobs','job_assignments','quotes','invoices','payments','expenses','notifications','notification_preferences','subscriptions','subscription_payments','audit_logs'] loop
    execute format('alter table public.%I enable row level security',tab);
    if tab='notifications' then
      execute format('create policy %I on public.%I for select to authenticated using(public.is_business_member(business_id) and user_id=auth.uid())',tab||'_read_member',tab);
      execute format('create policy %I on public.%I for update to authenticated using(public.is_business_member(business_id) and user_id=auth.uid()) with check(public.is_business_member(business_id) and user_id=auth.uid())',tab||'_update_self',tab);
    elsif tab='business_settings' then
      execute format('create policy %I on public.%I for all to authenticated using(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[])) with check(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[]))',tab||'_manager_all',tab);
    elsif tab='subscriptions' or tab='subscription_payments' then
      execute format('create policy %I on public.%I for select to authenticated using(public.is_business_member(business_id))',tab||'_read_member',tab);
    elsif tab='audit_logs' then
      execute format('create policy %I on public.%I for select to authenticated using(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[]))',tab||'_read_manager',tab);
    else
      execute format('create policy %I on public.%I for select to authenticated using(public.is_business_member(business_id))',tab||'_read_member',tab);
      execute format('create policy %I on public.%I for insert to authenticated with check(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[]))',tab||'_insert_manager',tab);
      execute format('create policy %I on public.%I for update to authenticated using(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[])) with check(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[]))',tab||'_update_manager',tab);
      execute format('create policy %I on public.%I for delete to authenticated using(public.has_business_role(business_id,array[''owner'',''manager'']::public.business_role[]))',tab||'_delete_manager',tab);
    end if;
  end loop;
end $$;

alter table public.plans enable row level security;
alter table public.plan_prices enable row level security;
create policy plans_read_active on public.plans for select to anon,authenticated using(is_active);
create policy plan_prices_read on public.plan_prices for select to anon,authenticated using(exists(select 1 from public.plans p where p.id=plan_id and p.is_active));
alter table public.device_tokens enable row level security;
create policy device_tokens_owner_all on public.device_tokens for all to authenticated using(user_id=auth.uid() and (business_id is null or public.is_business_member(business_id))) with check(user_id=auth.uid() and (business_id is null or public.is_business_member(business_id)));
alter table public.booking_rate_limits enable row level security;

revoke all on function public.check_booking_rate_limit(text) from public,anon,authenticated;
grant execute on function public.check_booking_rate_limit(text) to service_role;
revoke all on function public.finalize_onboarding(jsonb) from public,anon;
grant execute on function public.finalize_onboarding(jsonb) to authenticated;
revoke update on public.profiles from authenticated;
grant update(full_name,country_code,onboarding_draft) on public.profiles to authenticated;
revoke insert on public.businesses from authenticated;
grant execute on function public.get_public_booking_page(text) to anon,authenticated;
grant execute on function public.get_public_booking_status(text) to anon,authenticated;
grant execute on function public.admin_overview() to authenticated;
grant execute on function public.admin_list_businesses(text) to authenticated;
grant execute on function public.admin_set_business_suspension(uuid,boolean) to authenticated;
grant execute on function public.admin_set_plan_price(text,public.country_code,bigint,bigint,integer,integer,integer) to authenticated;
revoke update on public.notifications from authenticated;
grant update(is_read) on public.notifications to authenticated;

-- Private buckets. Uploads to booking photos are performed by the booking Edge Function with the service role.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
  ('business-logos','business-logos',false,5242880,array['image/jpeg','image/png','image/webp']),
  ('booking-photos','booking-photos',false,5242880,array['image/jpeg','image/png','image/webp']),
  ('job-photos','job-photos',false,10485760,array['image/jpeg','image/png','image/webp']),
  ('expense-receipts','expense-receipts',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']),
  ('documents','documents',false,20971520,array['application/pdf'])
on conflict(id) do nothing;
create policy business_files_member_read on storage.objects for select to authenticated using(bucket_id in ('business-logos','job-photos','expense-receipts','documents') and public.is_business_member((storage.foldername(name))[1]::uuid));
create policy booking_photo_files_read on storage.objects for select to authenticated using(bucket_id='booking-photos' and (public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[]) or exists(select 1 from public.bookings b where b.id=(storage.foldername(name))[2]::uuid and b.assigned_to=auth.uid())));
create policy business_files_manager_upload on storage.objects for insert to authenticated with check(bucket_id in ('business-logos','job-photos','expense-receipts','documents') and public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[]));
create policy business_files_manager_update on storage.objects for update to authenticated using(public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[])) with check(public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[]));
create policy business_files_manager_delete on storage.objects for delete to authenticated using(public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[]));

insert into public.plans(code,name,description,features,display_order) values
('free','Free','The essentials to get your business moving.','{"booking_page":true,"calendar":"basic","jobs":"basic","bookings_limit":30,"customers_limit":50,"staff_limit":1}',1),
('starter','Starter','More room for a growing business.','{"booking_page":true,"quotes":true,"invoices":true,"expenses":true,"reports":"basic","staff_limit":2}',2),
('professional','Professional','More tools for a busy team.','{"booking_page":true,"quotes":true,"invoices":true,"expenses":true,"reports":"advanced","calendar":"advanced","bookings_limit":null,"customers_limit":null,"staff_limit":10}',3),
('business','Business','Flexible tools for multiple teams.','{"booking_page":true,"quotes":true,"invoices":true,"expenses":true,"reports":"advanced","calendar":"team","custom_branding":true,"priority_support":true,"staff_limit":null}',4)
on conflict(code) do nothing;
insert into public.plan_prices(plan_id,country_code,currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit)
select p.id,v.country_code::public.country_code,v.currency,v.monthly_minor,v.yearly_minor,v.booking_limit,v.customer_limit,v.staff_limit from public.plans p join (values
('free','GB','GBP',0,0,30,50,1),
('free','US','USD',0,0,30,50,1),
('free','NG','NGN',0,0,30,50,1)
) as v(plan_code,country_code,currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit) on v.plan_code=p.code
on conflict(plan_id,country_code) do nothing;

alter table public.quote_items enable row level security;
create policy quote_items_member_read on public.quote_items for select to authenticated using(exists(select 1 from public.quotes q where q.id=quote_id and public.is_business_member(q.business_id)));
create policy quote_items_manager_all on public.quote_items for all to authenticated using(exists(select 1 from public.quotes q where q.id=quote_id and public.has_business_role(q.business_id,array['owner','manager']::public.business_role[]))) with check(exists(select 1 from public.quotes q where q.id=quote_id and public.has_business_role(q.business_id,array['owner','manager']::public.business_role[])));
alter table public.invoice_items enable row level security;
create policy invoice_items_member_read on public.invoice_items for select to authenticated using(exists(select 1 from public.invoices i where i.id=invoice_id and public.has_business_role(i.business_id,array['owner','manager']::public.business_role[])));
create policy invoice_items_manager_all on public.invoice_items for all to authenticated using(exists(select 1 from public.invoices i where i.id=invoice_id and public.has_business_role(i.business_id,array['owner','manager']::public.business_role[]))) with check(exists(select 1 from public.invoices i where i.id=invoice_id and public.has_business_role(i.business_id,array['owner','manager']::public.business_role[])));

-- Staff can see bookings/jobs assigned to them. Customer PII and financial records are manager-only.
drop policy bookings_read_member on public.bookings;
create policy bookings_read_assigned on public.bookings for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or assigned_to=auth.uid());
drop policy booking_photos_read_member on public.booking_photos;
create policy booking_photos_read_assigned on public.booking_photos for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.bookings b where b.id=booking_id and b.assigned_to=auth.uid()));
drop policy jobs_read_member on public.jobs;
create policy jobs_read_assigned on public.jobs for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=id and a.user_id=auth.uid()));
drop policy jobs_update_manager on public.jobs;
create policy jobs_update_assigned on public.jobs for update to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())) with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid()));
drop policy customers_read_member on public.customers;
create policy customers_read_manager on public.customers for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy quotes_read_member on public.quotes;
create policy quotes_read_manager on public.quotes for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy invoices_read_member on public.invoices;
create policy invoices_read_manager on public.invoices for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy payments_read_member on public.payments;
create policy payments_read_manager on public.payments for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy expenses_read_member on public.expenses;
create policy expenses_read_manager on public.expenses for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy subscriptions_read_member on public.subscriptions;
create policy subscriptions_read_manager on public.subscriptions for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy subscription_payments_read_member on public.subscription_payments;
create policy subscription_payments_read_manager on public.subscription_payments for select to authenticated using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));
drop policy notification_preferences_read_member on public.notification_preferences;
create policy notification_preferences_read_self on public.notification_preferences for select to authenticated using(user_id=auth.uid() and public.is_business_member(business_id));
drop policy notification_preferences_insert_manager on public.notification_preferences;
create policy notification_preferences_insert_self on public.notification_preferences for insert to authenticated with check(user_id=auth.uid() and public.is_business_member(business_id));
drop policy notification_preferences_update_manager on public.notification_preferences;
create policy notification_preferences_update_self on public.notification_preferences for update to authenticated using(user_id=auth.uid() and public.is_business_member(business_id)) with check(user_id=auth.uid() and public.is_business_member(business_id));
alter table public.plans enable row level security;
create policy plans_admin_manage on public.plans for all to authenticated using(exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin')) with check(exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'));
alter table public.plan_prices enable row level security;
create policy plan_prices_admin_manage on public.plan_prices for all to authenticated using(exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin')) with check(exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'));

-- Table privileges are separate from RLS policies. RLS still scopes every row.
grant usage on schema public to anon,authenticated;
grant select on public.profiles,public.businesses,public.business_members,public.business_settings,public.services,public.bookings,public.booking_photos,public.jobs,public.customers,public.quotes,public.quote_items,public.invoices,public.invoice_items,public.payments,public.expenses,public.notifications,public.plans,public.plan_prices to authenticated;
grant select on public.plans,public.plan_prices to anon;
grant insert on public.services to authenticated;
grant update(status) on public.bookings to authenticated;

-- Realtime feeds are limited to tenant-protected booking and notification records.
do $$ begin
  alter publication supabase_realtime add table public.bookings;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; when undefined_object then null; end $$;
