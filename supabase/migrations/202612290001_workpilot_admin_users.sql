alter table public.profiles
  add column if not exists account_suspended boolean not null default false,
  add column if not exists account_removed_at timestamptz;

create or replace function public.is_current_user_active()
returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(
    select 1 from public.profiles p
    where p.id=auth.uid()
      and not p.account_suspended
      and p.account_removed_at is null
  )
$$;

create or replace function public.is_business_member(target_business uuid)
returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select public.is_current_user_active() and exists(
    select 1 from public.business_members m
    join public.businesses b on b.id=m.business_id
    where m.business_id=target_business and m.user_id=auth.uid()
      and m.invite_status='active' and not b.is_suspended
  )
$$;

create or replace function public.has_business_role(target_business uuid, allowed public.business_role[])
returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select public.is_current_user_active() and exists(
    select 1 from public.business_members m
    join public.businesses b on b.id=m.business_id
    where m.business_id=target_business and m.user_id=auth.uid()
      and m.invite_status='active' and m.role=any(allowed) and not b.is_suspended
  )
$$;

create or replace function public.is_current_user_email_verified()
returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select public.is_current_user_active() and exists(
    select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null
  )
$$;

create or replace function public.require_active_business_owner()
returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  if auth.uid() is not null and not public.is_current_user_active() then
    raise exception 'This account cannot create a business workspace.' using errcode='42501';
  end if;
  return new;
end $$;

drop trigger if exists businesses_require_active_owner on public.businesses;
create trigger businesses_require_active_owner before insert on public.businesses
  for each row execute function public.require_active_business_owner();

create or replace function public.admin_overview()
returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin')
     or not public.is_current_user_active() then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  select jsonb_build_object(
    'businesses',(select count(*) from public.businesses),
    'users',(select count(*) from public.profiles where account_removed_at is null),
    'active_subscriptions',(select count(*) from public.subscriptions where status='active'),
    'pending_bookings',(select count(*) from public.bookings where status='pending')
  ) into result;
  return result;
end $$;

create or replace function public.admin_list_users(search_term text default null)
returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin')
     or not public.is_current_user_active() then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(user_rows) order by user_rows.created_at desc),'[]'::jsonb)
    into result
  from (
    select p.id as user_id,u.email,p.full_name,p.platform_role,p.account_suspended,
      p.account_removed_at,u.email_confirmed_at,u.last_sign_in_at,p.created_at
    from public.profiles p
    left join auth.users u on u.id=p.id
    where p.account_removed_at is null
      and (nullif(trim(search_term),'') is null
        or coalesce(p.full_name,'') ilike '%'||trim(search_term)||'%'
        or coalesce(u.email,'') ilike '%'||trim(search_term)||'%')
    order by p.created_at desc
    limit 500
  ) user_rows;
  return result;
end $$;

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using(id=auth.uid() and public.is_current_user_active())
  with check(id=auth.uid() and public.is_current_user_active());

drop policy if exists businesses_insert_owner on public.businesses;
create policy businesses_insert_owner on public.businesses for insert to authenticated
  with check(owner_id=auth.uid() and public.is_current_user_active());

drop policy if exists device_tokens_owner_all on public.device_tokens;
create policy device_tokens_owner_all on public.device_tokens for all to authenticated
  using(public.is_current_user_active() and user_id=auth.uid() and (business_id is null or public.is_business_member(business_id)))
  with check(public.is_current_user_active() and user_id=auth.uid() and (business_id is null or public.is_business_member(business_id)));

drop policy if exists bookings_read_assigned on public.bookings;
create policy bookings_read_assigned on public.bookings for select to authenticated
  using(public.is_current_user_active() and (public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or assigned_to=auth.uid()));

drop policy if exists booking_photos_read_assigned on public.booking_photos;
create policy booking_photos_read_assigned on public.booking_photos for select to authenticated
  using(public.is_current_user_active() and (public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.bookings b where b.id=booking_id and b.assigned_to=auth.uid())));

drop policy if exists jobs_read_assigned on public.jobs;
create policy jobs_read_assigned on public.jobs for select to authenticated
  using(public.is_current_user_active() and (public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=id and a.user_id=auth.uid())));

drop policy if exists jobs_update_assigned on public.jobs;
create policy jobs_update_assigned on public.jobs for update to authenticated
  using(public.is_current_user_active() and (public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())))
  with check(public.is_current_user_active() and (public.has_business_role(business_id,array['owner','manager']::public.business_role[]) or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())));

drop policy if exists booking_photo_files_read on storage.objects;
create policy booking_photo_files_read on storage.objects for select to authenticated
  using(public.is_current_user_active() and bucket_id='booking-photos' and (public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[]) or exists(select 1 from public.bookings b where b.id=(storage.foldername(name))[2]::uuid and b.assigned_to=auth.uid())));

drop policy if exists plans_admin_manage on public.plans;
create policy plans_admin_manage on public.plans for all to authenticated
  using(public.is_current_user_active() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'))
  with check(public.is_current_user_active() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'));

drop policy if exists plan_prices_admin_manage on public.plan_prices;
create policy plan_prices_admin_manage on public.plan_prices for all to authenticated
  using(public.is_current_user_active() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'))
  with check(public.is_current_user_active() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin'));

revoke all on function public.is_current_user_active() from public,anon;
grant execute on function public.is_current_user_active() to authenticated;
revoke all on function public.admin_list_users(text) from public,anon;
grant execute on function public.admin_list_users(text) to authenticated;
