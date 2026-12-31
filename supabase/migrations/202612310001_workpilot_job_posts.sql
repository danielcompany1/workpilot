-- Customer job posts, provider matching, offers and one-transaction booking.
-- Additive: existing bookings, jobs, calendar and services tables are reused.
-- Browsers never read these tables directly. Every read and write goes through
-- the functions below, so private contact details cannot leak through the API.

-- ---------------------------------------------------------------- managed lists
create table public.service_categories (
  id text primary key check(id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null unique,
  is_active boolean not null default true
);
create table public.service_category_aliases (
  alias text primary key check(alias=lower(trim(alias))),
  category_id text not null references public.service_categories(id) on delete cascade
);
create table public.service_cities (
  id text primary key check(id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  country_code public.country_code not null,
  state text not null,
  name text not null,
  is_active boolean not null default true,
  unique(country_code,state,name)
);

insert into public.service_categories(id,name) values
('barber','Barber'),('hairdresser','Hairdresser'),('makeup-artist','Makeup artist'),('nail-technician','Nail technician'),
('massage','Massage therapist'),('plumber','Plumber'),('electrician','Electrician'),('cleaner','Cleaner'),('carpenter','Carpenter'),
('painter','Painter'),('tiler','Tiler'),('bricklayer','Bricklayer'),('welder','Welder'),('handyman','Handyman'),
('ac-repair','AC and fridge repair'),('generator-repair','Generator repair'),('solar-installer','Solar installer'),
('mechanic','Mechanic'),('phone-repair','Phone repair'),('computer-repair','Computer repair'),('tailor','Tailor'),
('laundry','Laundry'),('caterer','Caterer'),('event-planner','Event planner'),('photographer','Photographer'),
('gardener','Gardener'),('pest-control','Pest control'),('mover','Mover'),('tutor','Tutor');

insert into public.service_category_aliases(alias,category_id) select lower(name),id from public.service_categories;
insert into public.service_category_aliases(alias,category_id) values
('barbing','barber'),('barbers','barber'),('barbershop','barber'),('barber shop','barber'),('barbing salon','barber'),('haircut','barber'),('hair cut','barber'),
('hairdressing','hairdresser'),('hair stylist','hairdresser'),('hair braiding','hairdresser'),('braiding','hairdresser'),
('makeup','makeup-artist'),('make up','makeup-artist'),('nails','nail-technician'),('manicure','nail-technician'),('pedicure','nail-technician'),
('massage','massage'),('plumbing','plumber'),('plumbers','plumber'),('electrical','electrician'),('electricians','electrician'),('wiring','electrician'),
('cleaning','cleaner'),('house cleaning','cleaner'),('deep cleaning','cleaner'),('carpentry','carpenter'),('furniture','carpenter'),
('painting','painter'),('painting and decorating','painter'),('tiling','tiler'),('bricklaying','bricklayer'),('mason','bricklayer'),
('welding','welder'),('repairs','handyman'),('ac repair','ac-repair'),('fridge repair','ac-repair'),('air conditioning','ac-repair'),
('gen repair','generator-repair'),('solar','solar-installer'),('solar installation','solar-installer'),
('car repair','mechanic'),('auto mechanic','mechanic'),('phone repairs','phone-repair'),('laptop repair','computer-repair'),('it support','computer-repair'),
('tailoring','tailor'),('fashion designer','tailor'),('sewing','tailor'),('dry cleaning','laundry'),('catering','caterer'),
('event planning','event-planner'),('photography','photographer'),('gardening','gardener'),('landscaping','gardener'),
('fumigation','pest-control'),('moving','mover'),('tutoring','tutor'),('home lesson','tutor');

insert into public.service_cities(id,country_code,state,name)
select lower(v.cc)||'-'||trim(both '-' from regexp_replace(lower(v.state||'-'||v.city),'[^a-z0-9]+','-','g')),v.cc::public.country_code,v.state,v.city
from (values
('NG','Osun','Osogbo'),('NG','Osun','Ile-Ife'),('NG','Osun','Ilesa'),('NG','Osun','Ede'),('NG','Osun','Iwo'),
('NG','FCT','Abuja'),('NG','FCT','Gwagwalada'),('NG','Lagos','Ikeja'),('NG','Lagos','Lagos Island'),('NG','Lagos','Lekki'),
('NG','Lagos','Ikorodu'),('NG','Lagos','Surulere'),('NG','Lagos','Yaba'),('NG','Lagos','Badagry'),('NG','Lagos','Epe'),
('NG','Oyo','Ibadan'),('NG','Oyo','Ogbomoso'),('NG','Oyo','Oyo'),('NG','Ogun','Abeokuta'),('NG','Ogun','Ijebu Ode'),('NG','Ogun','Sagamu'),('NG','Ogun','Ota'),
('NG','Ondo','Akure'),('NG','Ondo','Ondo'),('NG','Ekiti','Ado Ekiti'),('NG','Kwara','Ilorin'),('NG','Kwara','Offa'),
('NG','Edo','Benin City'),('NG','Delta','Warri'),('NG','Delta','Asaba'),('NG','Rivers','Port Harcourt'),('NG','Bayelsa','Yenagoa'),
('NG','Akwa Ibom','Uyo'),('NG','Cross River','Calabar'),('NG','Abia','Aba'),('NG','Abia','Umuahia'),('NG','Anambra','Awka'),('NG','Anambra','Onitsha'),('NG','Anambra','Nnewi'),
('NG','Enugu','Enugu'),('NG','Enugu','Nsukka'),('NG','Ebonyi','Abakaliki'),('NG','Imo','Owerri'),('NG','Benue','Makurdi'),('NG','Kogi','Lokoja'),
('NG','Nasarawa','Lafia'),('NG','Nasarawa','Keffi'),('NG','Niger','Minna'),('NG','Plateau','Jos'),('NG','Kaduna','Kaduna'),('NG','Kaduna','Zaria'),
('NG','Kano','Kano'),('NG','Katsina','Katsina'),('NG','Jigawa','Dutse'),('NG','Bauchi','Bauchi'),('NG','Gombe','Gombe'),('NG','Adamawa','Yola'),
('NG','Taraba','Jalingo'),('NG','Borno','Maiduguri'),('NG','Yobe','Damaturu'),('NG','Sokoto','Sokoto'),('NG','Kebbi','Birnin Kebbi'),('NG','Zamfara','Gusau'),
('GB','England','London'),('GB','England','Birmingham'),('GB','England','Manchester'),('GB','England','Leeds'),('GB','England','Liverpool'),('GB','England','Bristol'),
('GB','Scotland','Edinburgh'),('GB','Scotland','Glasgow'),('GB','Wales','Cardiff'),('GB','Northern Ireland','Belfast'),
('US','New York','New York City'),('US','California','Los Angeles'),('US','California','San Francisco'),('US','Illinois','Chicago'),
('US','Texas','Houston'),('US','Texas','Dallas'),('US','Georgia','Atlanta'),('US','Florida','Miami'),('US','Maryland','Baltimore')
) as v(cc,state,city);

-- -------------------------------------------------------------------- job tables
create table public.job_posts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references auth.users(id) on delete set null,
  category_id text not null references public.service_categories(id),
  city_id text not null references public.service_cities(id),
  area text not null check(length(trim(area)) between 2 and 100),
  description text not null check(length(trim(description)) between 20 and 2000),
  preferred_at timestamptz,
  budget_minor bigint check(budget_minor is null or budget_minor between 1 and 9000000000000),
  currency text not null check(currency in ('GBP','USD','NGN')),
  status text not null default 'open' check(status in ('open','taken','completed','cancelled','expired')),
  include_nearby boolean not null default false,
  booking_id uuid unique references public.bookings(id) on delete set null,
  removed_at timestamptz,
  published_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index job_posts_feed_idx on public.job_posts(status,published_at desc,id desc) where removed_at is null;
create index job_posts_match_idx on public.job_posts(category_id,city_id,status);
create index job_posts_preferred_idx on public.job_posts(preferred_at);
create index job_posts_customer_idx on public.job_posts(customer_id,created_at desc);
create trigger job_posts_updated_at before update on public.job_posts for each row execute function public.set_updated_at();

create table public.job_post_contacts (
  job_post_id uuid primary key references public.job_posts(id) on delete cascade,
  customer_name text not null,
  customer_email text not null,
  customer_phone text not null,
  exact_address text not null
);
create table public.job_post_photos (
  id uuid primary key default gen_random_uuid(),
  job_post_id uuid not null references public.job_posts(id) on delete cascade,
  storage_path text not null,
  created_at timestamptz not null default now(),
  unique(job_post_id,storage_path)
);

create table public.provider_job_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  is_available boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.provider_job_services (
  business_id uuid not null references public.businesses(id) on delete cascade,
  category_id text not null references public.service_categories(id) on delete cascade,
  primary key(business_id,category_id)
);
create index provider_job_services_category_idx on public.provider_job_services(category_id,business_id);
create table public.provider_service_areas (
  business_id uuid not null references public.businesses(id) on delete cascade,
  city_id text not null references public.service_cities(id) on delete cascade,
  areas text[] not null default '{}',
  primary key(business_id,city_id)
);
create index provider_service_areas_city_idx on public.provider_service_areas(city_id,business_id);

create table public.job_offers (
  id uuid primary key default gen_random_uuid(),
  job_post_id uuid not null references public.job_posts(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  price_minor bigint not null check(price_minor between 1 and 9000000000000),
  message text not null check(length(trim(message)) between 5 and 1000),
  earliest_at timestamptz not null,
  status text not null default 'pending' check(status in ('pending','accepted','declined','withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(job_post_id,business_id)
);
-- The database itself refuses a second accepted offer for the same job.
create unique index job_offers_one_accepted_idx on public.job_offers(job_post_id) where status='accepted';
create index job_offers_business_idx on public.job_offers(business_id,status);
create trigger job_offers_updated_at before update on public.job_offers for each row execute function public.set_updated_at();

-- One alert per provider per job. Each channel is a delivery row, so push, SMS or
-- WhatsApp can be added later without touching the matching rules.
create table public.job_alerts (
  id uuid primary key default gen_random_uuid(),
  job_post_id uuid not null references public.job_posts(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_user_id uuid not null references auth.users(id) on delete cascade,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique(job_post_id,business_id),
  unique(job_post_id,provider_user_id)
);
create index job_alerts_unread_idx on public.job_alerts(business_id) where seen_at is null;
create table public.job_alert_deliveries (
  alert_id uuid not null references public.job_alerts(id) on delete cascade,
  channel text not null check(channel in ('email','push','sms','whatsapp')),
  status text not null default 'pending' check(status in ('pending','sending','sent','failed','skipped')),
  updated_at timestamptz not null default now(),
  primary key(alert_id,channel)
);
create index job_alert_deliveries_pending_idx on public.job_alert_deliveries(channel,updated_at) where status='pending';

create table public.job_post_reports (
  job_post_id uuid not null references public.job_posts(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check(length(trim(reason)) between 5 and 500),
  created_at timestamptz not null default now(),
  primary key(job_post_id,reporter_id)
);
create table public.job_reviews (
  job_post_id uuid primary key references public.job_posts(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  rating smallint not null check(rating between 1 and 5),
  created_at timestamptz not null default now()
);
create index job_reviews_business_idx on public.job_reviews(business_id);

do $$ declare tab text; begin
  foreach tab in array array['service_categories','service_category_aliases','service_cities','job_posts','job_post_contacts','job_post_photos',
    'provider_job_settings','provider_job_services','provider_service_areas','job_offers','job_alerts','job_alert_deliveries','job_post_reports','job_reviews'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from public,anon,authenticated',tab);
    execute format('grant select,insert,update,delete on public.%I to service_role',tab);
  end loop;
end $$;

-- ---------------------------------------------------------------- shared helpers
create function public.job_status_now(p_status text,p_expires timestamptz) returns text
language sql stable set search_path=pg_catalog as $$
  select case when p_status='open' and p_expires<=now() then 'expired' else p_status end
$$;

create function public.job_timezone(p_country public.country_code) returns text
language sql immutable set search_path=pg_catalog as $$
  select case p_country::text when 'NG' then 'Africa/Lagos' when 'GB' then 'Europe/London' else 'America/New_York' end
$$;

create function public.require_job_user() returns uuid
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Verify your email address to continue.'; end if;
  if not public.is_current_user_active() then raise exception 'This account is suspended. Contact WorkPilot support.'; end if;
  if not public.is_current_user_email_verified() then raise exception 'Verify your email address to continue.'; end if;
  return auth.uid();
end $$;

-- Public text must not carry contact details or links.
create function public.require_safe_job_text(p_value text) returns void
language plpgsql immutable set search_path=pg_catalog as $$
begin
  if p_value ~* '[^\s@]+@[^\s@]+\.[a-z]{2,}' or p_value ~* '(https?://|www\.|wa\.me/|t\.me/)'
    or p_value ~ '(\d[\s().-]*){11,}' or p_value ~ '\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}' then
    raise exception 'Remove phone numbers, email addresses and links. Contact details are shared only after an offer is accepted.';
  end if;
end $$;

create function public.job_public_json(p_job uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('id',j.id,'category_id',j.category_id,'service',c.name,'description',j.description,'city_id',j.city_id,
    'city',ct.name,'state',ct.state,'country_code',ct.country_code,'area',j.area,'preferred_at',j.preferred_at,'budget_minor',j.budget_minor,'currency',j.currency,
    'status',public.job_status_now(j.status,j.expires_at),'published_at',j.published_at,'expires_at',j.expires_at,
    'offers_count',(select count(*) from public.job_offers o where o.job_post_id=j.id and o.status in ('pending','accepted')),
    'photos',coalesce((select jsonb_agg(p.storage_path order by p.created_at,p.id) from public.job_post_photos p where p.job_post_id=j.id),'[]'::jsonb))
  from public.job_posts j join public.service_categories c on c.id=j.category_id join public.service_cities ct on ct.id=j.city_id
  where j.id=p_job
$$;

create function public.alert_matching_providers(p_job uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare total integer;
begin
  with candidates as (
    select distinct on (b.owner_id) j.id as job_id,b.id as business_id,b.owner_id,c.name as service,ct.name as city,j.area
    from public.job_posts j
    join public.service_categories c on c.id=j.category_id
    join public.service_cities ct on ct.id=j.city_id
    join public.provider_job_services ps on ps.category_id=j.category_id
    join public.businesses b on b.id=ps.business_id and not b.is_suspended and b.deleted_at is null
    join public.provider_job_settings s on s.business_id=b.id and s.is_available
    join public.profiles p on p.id=b.owner_id and not p.account_suspended and p.account_removed_at is null
    where j.id=p_job and j.status='open' and j.expires_at>now() and j.removed_at is null and b.owner_id is distinct from j.customer_id
      and exists(select 1 from public.provider_service_areas a join public.service_cities ac on ac.id=a.city_id
        where a.business_id=b.id and (a.city_id=j.city_id or (j.include_nearby and ac.state=ct.state and ac.country_code=ct.country_code)))
    order by b.owner_id,b.created_at
  ), added as (
    insert into public.job_alerts(job_post_id,business_id,provider_user_id)
    select job_id,business_id,owner_id from candidates on conflict do nothing
    returning id,job_post_id,business_id,provider_user_id
  ), notices as (
    insert into public.notifications(business_id,user_id,type,title,body,entity_type,entity_id,deep_link)
    select a.business_id,a.provider_user_id,'job.nearby','New '||c.service||' job',c.area||', '||c.city,'job_post',a.job_post_id,'/app/nearby-jobs'
    from added a join candidates c on c.business_id=a.business_id
  )
  insert into public.job_alert_deliveries(alert_id,channel,status)
  select a.id,'email',case when coalesce(np.email_enabled,true) then 'pending' else 'skipped' end
  from added a left join public.notification_preferences np on np.user_id=a.provider_user_id and np.business_id=a.business_id;
  select count(*) into total from public.job_alerts where job_post_id=p_job;
  return total;
end $$;

create function public.expire_job_posts() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed integer;
begin
  update public.job_posts set status='expired' where status='open' and expires_at<=now();
  get diagnostics changed=row_count;
  update public.job_offers o set status='declined' from public.job_posts j where j.id=o.job_post_id and j.status='expired' and o.status='pending';
  return changed;
end $$;

-- ------------------------------------------------------------------- public reads
create function public.get_job_options() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'services',(select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'aliases',(select coalesce(jsonb_agg(a.alias),'[]'::jsonb) from public.service_category_aliases a where a.category_id=c.id)) order by c.name) from public.service_categories c where c.is_active),
    'cities',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'state',state,'country_code',country_code) order by country_code desc,state,name) from public.service_cities where is_active))
$$;

create function public.list_open_jobs(p_search text default null,p_service text default null,p_city text default null,p_date date default null,
  p_budget_min bigint default null,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(jsonb_agg(public.job_public_json(r.id) order by r.published_at desc,r.id desc),'[]'::jsonb) from (
    select j.id,j.published_at from public.job_posts j join public.service_cities ct on ct.id=j.city_id
    where j.status='open' and j.expires_at>now() and j.removed_at is null
      and (p_service is null or j.category_id=p_service) and (p_city is null or j.city_id=p_city)
      and (p_budget_min is null or j.budget_minor>=p_budget_min)
      and (p_date is null or j.preferred_at is null or (j.preferred_at at time zone public.job_timezone(ct.country_code))::date=p_date)
      and (nullif(trim(p_search),'') is null
        or strpos(lower(j.description||' '||j.area||' '||ct.name),lower(trim(p_search)))>0
        or j.category_id in (select a.category_id from public.service_category_aliases a where strpos(a.alias,lower(trim(p_search)))>0))
      and (p_before is null or (j.published_at,j.id)<(p_before,p_before_id))
    order by j.published_at desc,j.id desc limit 20
  ) r
$$;

create function public.get_public_job(p_job uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select public.job_public_json(j.id) from public.job_posts j where j.id=p_job and j.removed_at is null
$$;

-- ----------------------------------------------------------------- customer actions
create function public.create_job_post(payload jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); country public.country_code; new_id uuid; wanted timestamptz; alerts integer; account_email text;
begin
  -- One lock per customer makes the daily limit safe against parallel requests.
  perform pg_advisory_xact_lock(hashtextextended('job-post:'||uid::text,0));
  if (select count(*) from public.job_posts where customer_id=uid and created_at>now()-interval '24 hours')>=10 then
    raise exception 'You have reached the limit of 10 job posts in 24 hours. Try again tomorrow.';
  end if;
  if not exists(select 1 from public.service_categories where id=payload->>'category_id' and is_active) then raise exception 'Choose a service from the list.'; end if;
  select country_code into country from public.service_cities where id=payload->>'city_id' and is_active;
  if country is null then raise exception 'Choose a city from the list.'; end if;
  if length(trim(coalesce(payload->>'description',''))) not between 20 and 2000 then raise exception 'Describe the job in 20 to 2,000 characters.'; end if;
  if length(trim(coalesce(payload->>'area',''))) not between 2 and 100 then raise exception 'Enter the area.'; end if;
  if length(trim(coalesce(payload->>'name',''))) not between 2 and 120 then raise exception 'Enter your name.'; end if;
  if coalesce(payload->>'phone','') !~ '^\+[1-9]\d{7,14}$' then raise exception 'Enter a valid phone number.'; end if;
  if length(trim(coalesce(payload->>'address',''))) not between 5 and 500 then raise exception 'Enter the exact address. It stays private.'; end if;
  perform public.require_safe_job_text(payload->>'description'); perform public.require_safe_job_text(payload->>'area');
  wanted:=nullif(payload->>'preferred_at','')::timestamptz;
  if wanted is not null and wanted not between now()+interval '30 minutes' and now()+interval '180 days' then raise exception 'Choose a time in the future, within 180 days.'; end if;
  if exists(select 1 from public.job_posts where customer_id=uid and status='open' and expires_at>now() and category_id=payload->>'category_id'
    and city_id=payload->>'city_id' and lower(trim(description))=lower(trim(payload->>'description'))) then
    raise exception 'You already have this job open. Edit it from My jobs.';
  end if;
  -- Contact email is always the verified account email, never a typed value.
  select lower(email) into account_email from auth.users where id=uid;
  insert into public.job_posts(customer_id,category_id,city_id,area,description,preferred_at,budget_minor,currency,expires_at)
  values(uid,payload->>'category_id',payload->>'city_id',trim(payload->>'area'),trim(payload->>'description'),wanted,nullif(payload->>'budget_minor','')::bigint,
    case country::text when 'NG' then 'NGN' when 'GB' then 'GBP' else 'USD' end,least(now()+interval '7 days',coalesce(wanted,'infinity'::timestamptz)))
  returning id into new_id;
  insert into public.job_post_contacts values(new_id,trim(payload->>'name'),account_email,payload->>'phone',trim(payload->>'address'));
  alerts:=public.alert_matching_providers(new_id);
  return jsonb_build_object('id',new_id,'matched',alerts);
end $$;

create function public.update_job_post(p_job uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); j public.job_posts; wanted timestamptz;
begin
  select * into j from public.job_posts where id=p_job and customer_id=uid and removed_at is null for update;
  if not found then raise exception 'That job was not found.'; end if;
  if public.job_status_now(j.status,j.expires_at)<>'open' then raise exception 'Only open jobs can be edited.'; end if;
  if length(trim(coalesce(payload->>'description',''))) not between 20 and 2000 then raise exception 'Describe the job in 20 to 2,000 characters.'; end if;
  if length(trim(coalesce(payload->>'area',''))) not between 2 and 100 then raise exception 'Enter the area.'; end if;
  if length(trim(coalesce(payload->>'address',''))) not between 5 and 500 then raise exception 'Enter the exact address. It stays private.'; end if;
  perform public.require_safe_job_text(payload->>'description'); perform public.require_safe_job_text(payload->>'area');
  wanted:=nullif(payload->>'preferred_at','')::timestamptz;
  if wanted is not null and wanted is distinct from j.preferred_at and wanted not between now()+interval '30 minutes' and now()+interval '180 days' then
    raise exception 'Choose a time in the future, within 180 days.'; end if;
  update public.job_posts set description=trim(payload->>'description'),area=trim(payload->>'area'),preferred_at=wanted,
    budget_minor=nullif(payload->>'budget_minor','')::bigint,expires_at=least(j.published_at+interval '7 days',coalesce(wanted,'infinity'::timestamptz)) where id=p_job;
  update public.job_post_contacts set exact_address=trim(payload->>'address') where job_post_id=p_job;
  return public.job_public_json(p_job);
end $$;

create function public.cancel_job_post(p_job uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user();
begin
  update public.job_posts set status='cancelled' where id=p_job and customer_id=uid and status='open';
  if not found then raise exception 'Only open jobs can be cancelled here. Contact the provider about a job that is already taken.'; end if;
  update public.job_offers set status='declined' where job_post_id=p_job and status='pending';
end $$;

create function public.repost_job_post(p_job uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); j public.job_posts; c public.job_post_contacts; result jsonb;
begin
  select * into j from public.job_posts where id=p_job and customer_id=uid and removed_at is null;
  if not found then raise exception 'That job was not found.'; end if;
  if public.job_status_now(j.status,j.expires_at) not in ('cancelled','expired') then raise exception 'Only cancelled or expired jobs can be reposted.'; end if;
  select * into c from public.job_post_contacts where job_post_id=p_job;
  result:=public.create_job_post(jsonb_build_object('category_id',j.category_id,'city_id',j.city_id,'area',j.area,'description',j.description,
    'preferred_at',case when j.preferred_at>now()+interval '30 minutes' then j.preferred_at end,'budget_minor',j.budget_minor,
    'name',c.customer_name,'phone',c.customer_phone,'address',c.exact_address));
  insert into public.job_post_photos(job_post_id,storage_path) select (result->>'id')::uuid,storage_path from public.job_post_photos where job_post_id=p_job;
  return result;
end $$;

create function public.include_nearby_cities(p_job uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user();
begin
  update public.job_posts set include_nearby=true where id=p_job and customer_id=uid and status='open' and expires_at>now() and removed_at is null;
  if not found then raise exception 'That job is no longer open.'; end if;
  return public.alert_matching_providers(p_job);
end $$;

create function public.get_my_jobs() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); result jsonb;
begin
  perform public.expire_job_posts();
  select coalesce(jsonb_agg(public.job_public_json(j.id)||jsonb_build_object(
    'removed',j.removed_at is not null,'include_nearby',j.include_nearby,'address',c.exact_address,
    'matched',(select count(*) from public.job_alerts a where a.job_post_id=j.id),
    'rating',(select r.rating from public.job_reviews r where r.job_post_id=j.id),
    'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'business_name',b.name,'business_phone',case when o.status='accepted' then b.phone end,
        'price_minor',o.price_minor,'message',o.message,'earliest_at',o.earliest_at,'status',o.status,
        'rating',(select round(avg(r.rating),1) from public.job_reviews r where r.business_id=b.id),
        'reviews',(select count(*) from public.job_reviews r where r.business_id=b.id),
        'completed_jobs',(select count(*) from public.bookings bk where bk.business_id=b.id and bk.status='completed')) order by o.price_minor,o.created_at)
      from public.job_offers o join public.businesses b on b.id=o.business_id
      where o.job_post_id=j.id and o.status in ('pending','accepted') and (o.status='accepted' or (not b.is_suspended and b.deleted_at is null))),'[]'::jsonb)
  ) order by j.created_at desc),'[]'::jsonb) into result
  from public.job_posts j left join public.job_post_contacts c on c.job_post_id=j.id where j.customer_id=uid;
  return result;
end $$;

create function public.accept_job_offer(p_offer uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); j public.job_posts; o public.job_offers; c public.job_post_contacts; category text; country public.country_code;
  customer uuid; matched_service uuid; booking uuid; ref text;
begin
  -- Lock the job first. A competing accept waits here, then sees "taken".
  select jp.* into j from public.job_posts jp where jp.id=(select job_post_id from public.job_offers where id=p_offer) and jp.customer_id=uid and jp.removed_at is null for update;
  if not found then raise exception 'That offer was not found.'; end if;
  if public.job_status_now(j.status,j.expires_at)<>'open' then raise exception 'This job is no longer open.'; end if;
  select * into o from public.job_offers where id=p_offer for update;
  if o.status<>'pending' then raise exception 'This offer is no longer available.'; end if;
  if o.earliest_at<=now() then raise exception 'The time in this offer has passed. Ask the provider to update it, or choose another offer.'; end if;
  if not exists(select 1 from public.businesses b join public.profiles p on p.id=b.owner_id where b.id=o.business_id and not b.is_suspended and b.deleted_at is null
    and not p.account_suspended and p.account_removed_at is null) then raise exception 'This provider is no longer available.'; end if;
  select * into c from public.job_post_contacts where job_post_id=j.id;
  select name into category from public.service_categories where id=j.category_id;
  select country_code into country from public.service_cities where id=j.city_id;
  insert into public.customers(business_id,name,email,phone,country_code) values(o.business_id,c.customer_name,c.customer_email,c.customer_phone,country)
    on conflict(business_id,email) do update set name=excluded.name,phone=excluded.phone returning id into customer;
  select s.id into matched_service from public.services s join public.service_category_aliases a on a.alias=lower(trim(s.name))
    where s.business_id=o.business_id and s.is_active and a.category_id=j.category_id order by s.created_at limit 1;
  ref:='WP-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  begin
    insert into public.bookings(business_id,customer_id,service_id,reference,idempotency_key,status_token_hash,customer_name,customer_email,customer_phone,customer_country,service_name,service_address,notes,preferred_at)
    values(o.business_id,customer,matched_service,ref,gen_random_uuid(),encode(sha256(gen_random_uuid()::text::bytea),'hex'),c.customer_name,c.customer_email,c.customer_phone,country,category,
      c.exact_address,j.description,o.earliest_at) returning id into booking;
    -- The existing trigger turns an accepted booking into a calendar job.
    update public.bookings set status='accepted' where id=booking;
  exception when exclusion_violation then
    raise exception 'The provider has another booking at that time. Ask them to update their offer, or choose another one.';
  end;
  update public.job_offers set status='declined' where job_post_id=j.id and id<>o.id and status='pending';
  update public.job_offers set status='accepted' where id=o.id;
  update public.job_posts set status='taken',booking_id=booking where id=j.id;
  insert into public.notifications(business_id,user_id,type,title,body,entity_type,entity_id,deep_link)
    select o.business_id,m.user_id,'job.offer.accepted','Your offer was accepted',category||' · '||ref,'booking',booking,'/app/bookings'
    from public.business_members m where m.business_id=o.business_id and m.invite_status='active' and m.role in ('owner','manager');
  return jsonb_build_object('reference',ref,'job_id',j.id);
end $$;

create function public.rate_job(p_job uuid,p_rating integer) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user(); provider uuid;
begin
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Choose a rating from 1 to 5.'; end if;
  select o.business_id into provider from public.job_posts j join public.job_offers o on o.job_post_id=j.id and o.status='accepted'
    where j.id=p_job and j.customer_id=uid and j.status='completed';
  if provider is null then raise exception 'You can rate a job after it is completed.'; end if;
  insert into public.job_reviews(job_post_id,business_id,rating) values(p_job,provider,p_rating) on conflict(job_post_id) do update set rating=excluded.rating;
end $$;

create function public.report_job_post(p_job uuid,p_reason text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_user();
begin
  if length(trim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Tell us what is wrong in 5 to 500 characters.'; end if;
  if not exists(select 1 from public.job_posts where id=p_job and removed_at is null) then raise exception 'That job was not found.'; end if;
  if (select count(*) from public.job_post_reports where reporter_id=uid and created_at>now()-interval '24 hours')>=20 then raise exception 'You have sent too many reports today.'; end if;
  insert into public.job_post_reports values(p_job,uid,trim(p_reason)) on conflict do nothing;
end $$;

-- ----------------------------------------------------------------- provider actions
create function public.require_job_provider(p_business uuid) returns uuid
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  perform public.require_job_user();
  if not public.has_business_role(p_business,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.businesses where id=p_business and deleted_at is not null) then
    raise exception 'Only an owner or manager of an active business can do this.'; end if;
  return auth.uid();
end $$;

create function public.get_provider_job_settings(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  perform public.require_job_provider(p_business);
  if exists(select 1 from public.provider_job_settings where business_id=p_business) then
    return jsonb_build_object('saved',true,'is_available',(select is_available from public.provider_job_settings where business_id=p_business),
      'services',(select coalesce(jsonb_agg(category_id),'[]'::jsonb) from public.provider_job_services where business_id=p_business),
      'cities',(select coalesce(jsonb_agg(jsonb_build_object('city_id',city_id,'areas',areas)),'[]'::jsonb) from public.provider_service_areas where business_id=p_business));
  end if;
  -- First visit: suggest values from the existing Services and business address.
  return jsonb_build_object('saved',false,'is_available',false,
    'services',(select coalesce(jsonb_agg(distinct a.category_id),'[]'::jsonb) from public.service_category_aliases a
      where a.alias in (select lower(trim(name)) from public.services where business_id=p_business and is_active union select lower(trim(category)) from public.businesses where id=p_business)),
    'cities',(select coalesce(jsonb_agg(jsonb_build_object('city_id',c.id,'areas','{}'::text[])),'[]'::jsonb) from public.service_cities c join public.businesses b on b.id=p_business
      where lower(c.name)=lower(trim(b.city)) and c.country_code=b.country_code));
end $$;

create function public.save_provider_job_settings(p_business uuid,p_available boolean,p_services text[],p_cities jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.require_job_provider(p_business);
  if p_available and (coalesce(cardinality(p_services),0)=0 or jsonb_array_length(coalesce(p_cities,'[]'::jsonb))=0) then
    raise exception 'Choose at least one service and one city before you go available.'; end if;
  if cardinality(p_services)>30 or jsonb_array_length(coalesce(p_cities,'[]'::jsonb))>50 then raise exception 'Choose up to 30 services and 50 cities.'; end if;
  insert into public.provider_job_settings(business_id,is_available) values(p_business,coalesce(p_available,false))
    on conflict(business_id) do update set is_available=excluded.is_available,updated_at=now();
  delete from public.provider_job_services where business_id=p_business;
  insert into public.provider_job_services select p_business,id from public.service_categories where id=any(p_services) and is_active;
  delete from public.provider_service_areas where business_id=p_business;
  insert into public.provider_service_areas(business_id,city_id,areas)
    select distinct on (c.id) p_business,c.id,array(select left(trim(x),100) from jsonb_array_elements_text(coalesce(v->'areas','[]'::jsonb)) x where trim(x)<>'' limit 30)
    from jsonb_array_elements(coalesce(p_cities,'[]'::jsonb)) v join public.service_cities c on c.id=v->>'city_id' and c.is_active;
end $$;

create function public.get_nearby_jobs(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  perform public.require_job_provider(p_business);
  select coalesce(jsonb_agg(public.job_public_json(r.id)||jsonb_build_object('unread',r.unread,'my_offer',r.my_offer) order by r.published_at desc),'[]'::jsonb) into result from (
    select j.id,j.published_at,exists(select 1 from public.job_alerts a where a.job_post_id=j.id and a.business_id=p_business and a.seen_at is null) as unread,
      (select jsonb_build_object('id',o.id,'price_minor',o.price_minor,'message',o.message,'earliest_at',o.earliest_at,'status',o.status)
        from public.job_offers o where o.job_post_id=j.id and o.business_id=p_business) as my_offer
    from public.job_posts j join public.service_cities ct on ct.id=j.city_id
    where j.removed_at is null and (
      exists(select 1 from public.job_offers o where o.job_post_id=j.id and o.business_id=p_business)
      or (j.status='open' and j.expires_at>now() and j.customer_id is distinct from auth.uid()
        and exists(select 1 from public.provider_job_services ps where ps.business_id=p_business and ps.category_id=j.category_id)
        and exists(select 1 from public.provider_service_areas pa join public.service_cities pc on pc.id=pa.city_id
          where pa.business_id=p_business and (pa.city_id=j.city_id or (j.include_nearby and pc.state=ct.state and pc.country_code=ct.country_code)))))
    order by j.published_at desc limit 100
  ) r;
  return result;
end $$;

create function public.count_unread_nearby_jobs(p_business uuid) returns integer
language sql stable security definer set search_path=public,pg_temp as $$
  select count(*)::integer from public.job_alerts a join public.job_posts j on j.id=a.job_post_id
  where a.business_id=p_business and a.seen_at is null and j.status='open' and j.expires_at>now() and j.removed_at is null
    and public.has_business_role(p_business,array['owner','manager']::public.business_role[])
$$;

create function public.mark_nearby_jobs_seen(p_business uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.require_job_provider(p_business);
  update public.job_alerts set seen_at=now() where business_id=p_business and seen_at is null;
  update public.notifications set is_read=true where business_id=p_business and user_id=auth.uid() and type='job.nearby' and not is_read;
end $$;

create function public.save_job_offer(p_job uuid,p_business uuid,p_price bigint,p_message text,p_earliest timestamptz) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=public.require_job_provider(p_business); j public.job_posts; saved uuid;
begin
  -- The share lock waits for an accept in progress, so a late offer cannot slip in.
  select * into j from public.job_posts where id=p_job and removed_at is null for share;
  if not found or public.job_status_now(j.status,j.expires_at)<>'open' then raise exception 'This job is no longer open.'; end if;
  if j.customer_id=uid then raise exception 'You cannot send an offer on your own job.'; end if;
  if p_price is null or p_price<1 or p_price>9000000000000 then raise exception 'Enter a valid price.'; end if;
  if length(trim(coalesce(p_message,''))) not between 5 and 1000 then raise exception 'Write a message of 5 to 1,000 characters.'; end if;
  perform public.require_safe_job_text(p_message);
  if p_earliest is null or p_earliest not between now() and now()+interval '180 days' then raise exception 'Choose an earliest time in the future.'; end if;
  if (select count(*) from public.job_offers where business_id=p_business and job_post_id<>p_job and created_at>now()-interval '24 hours')>=60 then
    raise exception 'You have reached the limit of 60 offers in 24 hours.'; end if;
  insert into public.job_offers(job_post_id,business_id,created_by,price_minor,message,earliest_at) values(p_job,p_business,uid,p_price,trim(p_message),p_earliest)
    on conflict(job_post_id,business_id) do update set price_minor=excluded.price_minor,message=excluded.message,earliest_at=excluded.earliest_at,status='pending'
    where public.job_offers.status in ('pending','withdrawn') returning id into saved;
  if saved is null then raise exception 'This offer can no longer be changed.'; end if;
  return saved;
end $$;

create function public.withdraw_job_offer(p_job uuid,p_business uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.require_job_provider(p_business);
  update public.job_offers set status='withdrawn' where job_post_id=p_job and business_id=p_business and status='pending';
  if not found then raise exception 'This offer can no longer be withdrawn.'; end if;
end $$;

create function public.get_job_contact(p_job uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('name',c.customer_name,'email',c.customer_email,'phone',c.customer_phone,'address',c.exact_address)
  from public.job_posts j join public.job_post_contacts c on c.job_post_id=j.id
  where j.id=p_job and public.is_current_user_active() and (j.customer_id=auth.uid()
    or exists(select 1 from public.job_offers o where o.job_post_id=j.id and o.status='accepted'
      and public.has_business_role(o.business_id,array['owner','manager']::public.business_role[])))
$$;

-- Finishing or cancelling the booking updates the customer's job.
create function public.sync_job_post_from_booking() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.status='completed' then update public.job_posts set status='completed' where booking_id=new.id and status='taken';
  elsif new.status in ('declined','cancelled') then update public.job_posts set status='cancelled' where booking_id=new.id and status='taken'; end if;
  return new;
end $$;
create trigger booking_status_job_post_sync after update of status on public.bookings for each row execute function public.sync_job_post_from_booking();

-- ----------------------------------------------------------------- admin moderation
create function public.admin_list_reported_jobs() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(public.job_public_json(r.job_post_id)||jsonb_build_object('reports',r.total,'reasons',r.reasons) order by r.latest desc),'[]'::jsonb)
    from (select rp.job_post_id,count(*) as total,max(rp.created_at) as latest,jsonb_agg(rp.reason order by rp.created_at desc) as reasons
      from public.job_post_reports rp join public.job_posts j on j.id=rp.job_post_id and j.removed_at is null group by rp.job_post_id order by max(rp.created_at) desc limit 100) r);
end $$;

create function public.admin_remove_job_post(p_job uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  update public.job_posts set removed_at=now(),status=case when status='open' then 'cancelled' else status end where id=p_job and removed_at is null;
  if not found then raise exception 'That job was already removed.'; end if;
  update public.job_offers set status='declined' where job_post_id=p_job and status='pending';
  insert into public.audit_logs(actor_id,action,entity_type,entity_id) values(auth.uid(),'job_post.removed','job_post',p_job);
end $$;

-- --------------------------------------------------------- email queue (server only)
create function public.claim_job_alert_emails(p_limit integer default 50)
returns table(alert_id uuid,email text,service text,city text,area text,description text,job_id uuid)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  return query
  with picked as (
    select d.alert_id from public.job_alert_deliveries d where d.channel='email' and d.status='pending'
    order by d.updated_at limit least(greatest(p_limit,1),100) for update skip locked
  ), claimed as (
    update public.job_alert_deliveries d set status='sending',updated_at=now() from picked p where d.alert_id=p.alert_id and d.channel='email' returning d.alert_id
  )
  select a.id,u.email::text,c.name,ct.name,j.area,left(j.description,200),j.id
  from claimed cl join public.job_alerts a on a.id=cl.alert_id join auth.users u on u.id=a.provider_user_id
  join public.job_posts j on j.id=a.job_post_id join public.service_categories c on c.id=j.category_id join public.service_cities ct on ct.id=j.city_id;
end $$;

-- ------------------------------------------------------------------------- privileges
do $$ declare fn regprocedure; begin
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (
    'job_status_now','job_timezone','require_job_user','require_safe_job_text','job_public_json','alert_matching_providers','expire_job_posts','get_job_options','list_open_jobs',
    'get_public_job','create_job_post','update_job_post','cancel_job_post','repost_job_post','include_nearby_cities','get_my_jobs','accept_job_offer','rate_job','report_job_post',
    'require_job_provider','get_provider_job_settings','save_provider_job_settings','get_nearby_jobs','count_unread_nearby_jobs','mark_nearby_jobs_seen','save_job_offer',
    'withdraw_job_offer','get_job_contact','sync_job_post_from_booking','admin_list_reported_jobs','admin_remove_job_post','claim_job_alert_emails') loop
    execute format('revoke all on function %s from public,anon,authenticated',fn);
  end loop;
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('get_job_options','list_open_jobs','get_public_job') loop
    execute format('grant execute on function %s to anon,authenticated',fn);
  end loop;
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (
    'create_job_post','update_job_post','cancel_job_post','repost_job_post','include_nearby_cities','get_my_jobs','accept_job_offer','rate_job','report_job_post','get_provider_job_settings',
    'save_provider_job_settings','get_nearby_jobs','count_unread_nearby_jobs','mark_nearby_jobs_seen','save_job_offer','withdraw_job_offer','get_job_contact','admin_list_reported_jobs','admin_remove_job_post') loop
    execute format('grant execute on function %s to authenticated',fn);
  end loop;
end $$;
grant execute on function public.claim_job_alert_emails(integer) to service_role;

-- Photos are public because the feed is public. Only the Edge Function uploads,
-- after it removes location and camera metadata. File names are random.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('job-post-photos','job-post-photos',true,5242880,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;

-- Expired jobs are hidden immediately by every query. Where pg_cron is enabled,
-- the stored status is also tidied every 15 minutes.
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('workpilot-expire-job-posts','*/15 * * * *','select public.expire_job_posts()');
  end if;
end $$;

notify pgrst,'reload schema';
