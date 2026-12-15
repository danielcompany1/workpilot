-- Platform administrators can control booking publication, suspend access, and
-- archive businesses without destroying their records.
alter table public.businesses
  add column if not exists deleted_at timestamptz;

create or replace function public.admin_list_businesses(search_term text default null)
returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(business_rows)), '[]'::jsonb) into result
  from (
    select b.id,b.name,b.slug,b.country_code,b.category,b.is_published,b.is_suspended,b.deleted_at,b.created_at,
      u.email as owner_email,p.name as plan_name,s.status as subscription_status
    from public.businesses b
    join auth.users u on u.id=b.owner_id
    left join public.subscriptions s on s.business_id=b.id
    left join public.plans p on p.id=s.plan_id
    where nullif(trim(search_term),'') is null
      or b.name ilike '%'||trim(search_term)||'%'
      or b.slug ilike '%'||trim(search_term)||'%'
      or u.email ilike '%'||trim(search_term)||'%'
    order by b.created_at desc
    limit 200
  ) business_rows;
  return result;
end $$;

create or replace function public.admin_set_business_published(target_business uuid, published boolean)
returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  if published and exists(select 1 from public.businesses where id=target_business and deleted_at is not null) then
    raise exception 'Restore the archived business before activating its booking page.';
  end if;

  update public.businesses set is_published=published where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(target_business,auth.uid(),case when published then 'business.published' else 'business.unpublished' end,
    'business',target_business,jsonb_build_object('is_published',published));
end $$;

create or replace function public.admin_set_business_suspension(target_business uuid, suspended boolean)
returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  if not suspended and exists(select 1 from public.businesses where id=target_business and deleted_at is not null) then
    raise exception 'Restore the archived business before reactivating access.';
  end if;

  update public.businesses set is_suspended=suspended where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(target_business,auth.uid(),case when suspended then 'business.suspended' else 'business.reactivated' end,
    'business',target_business,jsonb_build_object('is_suspended',suspended));
end $$;

create or replace function public.admin_archive_business(target_business uuid)
returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;

  update public.businesses
  set is_published=false,is_suspended=true,deleted_at=now()
  where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is already archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(target_business,auth.uid(),'business.archived','business',target_business,
    jsonb_build_object('is_published',false,'is_suspended',true,'recoverable',true));
end $$;

create or replace function public.admin_restore_business(target_business uuid)
returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;

  update public.businesses
  set deleted_at=null,is_suspended=false,is_published=false
  where id=target_business and deleted_at is not null;
  if not found then raise exception 'Archived business was not found.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
  values(target_business,auth.uid(),'business.restored','business',target_business,
    jsonb_build_object('is_published',false,'is_suspended',false));
end $$;

revoke all on function public.admin_list_businesses(text) from public,anon;
revoke all on function public.admin_set_business_published(uuid,boolean) from public,anon;
revoke all on function public.admin_set_business_suspension(uuid,boolean) from public,anon;
revoke all on function public.admin_archive_business(uuid) from public,anon;
revoke all on function public.admin_restore_business(uuid) from public,anon;

grant execute on function public.admin_list_businesses(text) to authenticated;
grant execute on function public.admin_set_business_published(uuid,boolean) to authenticated;
grant execute on function public.admin_set_business_suspension(uuid,boolean) to authenticated;
grant execute on function public.admin_archive_business(uuid) to authenticated;
grant execute on function public.admin_restore_business(uuid) to authenticated;
