-- Jobs fields used by the app. Existing rows receive safe defaults; job_type is free text.
alter table public.jobs
  add column if not exists title text not null default 'Untitled job',
  add column if not exists job_type text not null default 'General',
  add column if not exists priority text not null default 'normal',
  add column if not exists status text not null default 'scheduled',
  add column if not exists service_id uuid references public.services(id) on delete set null,
  add column if not exists customer_id uuid references public.customers(id) on delete set null,
  add column if not exists starts_at timestamptz not null default now(),
  add column if not exists ends_at timestamptz not null default (now() + interval '1 hour'),
  add column if not exists service_address text,
  add column if not exists notes text;

alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check
  check (status in ('scheduled','in_progress','on_hold','waiting_for_parts','waiting_for_customer','ready_for_review','completed','cancelled'));
alter table public.jobs drop constraint if exists jobs_priority_check;
alter table public.jobs add constraint jobs_priority_check
  check (priority in ('low','normal','high','urgent'));

-- Managers may create/edit/delete within their own business through the policies
-- already attached to jobs. Staff retain only the existing assigned-job RLS scope.
grant select, insert, delete on public.jobs to authenticated;
grant update(status) on public.jobs to authenticated;

create or replace function public.save_business_job(
  target_business uuid,
  target_job uuid,
  job_title text,
  job_type text,
  job_priority text,
  job_status text,
  job_starts_at timestamptz,
  job_ends_at timestamptz,
  job_service_id uuid,
  job_customer_id uuid,
  job_service_address text,
  job_notes text
)
returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare saved_job uuid;
begin
  if not public.has_business_role(target_business,array['owner','manager']::public.business_role[]) then
    raise exception 'Manager access is required to save jobs.' using errcode='42501';
  end if;
  if nullif(trim(job_title),'') is null then raise exception 'Add a job title.'; end if;
  if job_starts_at is null or job_ends_at is null or job_starts_at>=job_ends_at then
    raise exception 'Choose an end time after the start time.';
  end if;
  if job_priority not in ('low','normal','high','urgent') then raise exception 'Choose a valid job priority.'; end if;
  if job_status not in ('scheduled','in_progress','on_hold','waiting_for_parts','waiting_for_customer','ready_for_review','completed','cancelled') then
    raise exception 'Choose a valid job status.';
  end if;
  if job_service_id is not null and not exists(select 1 from public.services s where s.id=job_service_id and s.business_id=target_business) then
    raise exception 'Choose a service from this business.';
  end if;
  if job_customer_id is not null and not exists(select 1 from public.customers c where c.id=job_customer_id and c.business_id=target_business) then
    raise exception 'Choose a customer from this business.';
  end if;

  if target_job is null then
    insert into public.jobs(business_id,title,job_type,priority,status,starts_at,ends_at,service_id,customer_id,service_address,notes)
    values(target_business,trim(job_title),coalesce(nullif(trim(job_type),''),'General'),job_priority,job_status,job_starts_at,job_ends_at,job_service_id,job_customer_id,nullif(trim(job_service_address),''),nullif(trim(job_notes),''))
    returning id into saved_job;
  else
    update public.jobs set title=trim(job_title),job_type=coalesce(nullif(trim(job_type),''),'General'),priority=job_priority,status=job_status,
      starts_at=job_starts_at,ends_at=job_ends_at,service_id=job_service_id,customer_id=job_customer_id,
      service_address=nullif(trim(job_service_address),''),notes=nullif(trim(job_notes),'')
    where id=target_job and business_id=target_business returning id into saved_job;
    if saved_job is null then raise exception 'That job was not found in this workspace.'; end if;
  end if;
  return saved_job;
end $$;
revoke all on function public.save_business_job(uuid,uuid,text,text,text,text,timestamptz,timestamptz,uuid,uuid,text,text) from public,anon;
grant execute on function public.save_business_job(uuid,uuid,text,text,text,text,timestamptz,timestamptz,uuid,uuid,text,text) to authenticated;

-- These tables already have owner/manager RLS policies. These grants only make
-- the existing policies reachable through the API; they do not add row access.
grant insert, update, delete on public.quotes, public.quote_items,
  public.invoices, public.invoice_items, public.payments, public.expenses to authenticated;
grant update(name,category,description,email,phone,service_model,address_line1,address_line2,area,city,region,postal_code,lga,service_areas)
  on public.businesses to authenticated;

create or replace function public.get_business_team(target_business uuid)
returns table(user_id uuid,full_name text,email text,role public.business_role,invite_status text,created_at timestamptz)
language sql stable security definer set search_path=public,auth,pg_temp as $$
  select m.user_id,coalesce(nullif(p.full_name,''),'Team member'),coalesce(u.email,m.invited_email),m.role,m.invite_status,m.created_at
  from public.business_members m
  left join public.profiles p on p.id=m.user_id
  left join auth.users u on u.id=m.user_id
  where m.business_id=target_business
    and public.has_business_role(target_business,array['owner','manager']::public.business_role[])
  order by case m.role when 'owner' then 0 when 'manager' then 1 else 2 end,m.created_at asc
$$;
revoke all on function public.get_business_team(uuid) from public,anon;
grant execute on function public.get_business_team(uuid) to authenticated;

notify pgrst, 'reload schema';
