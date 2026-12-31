-- Safe suspend, reactivate, remove and delete-pending account actions.

-- Business and financial records outlive the account that created them. These
-- foreign keys had no delete rule, so they blocked account deletion.
-- businesses.owner_id deliberately keeps blocking: an owner is never hard-deleted.
do $$ declare tab text; con text; begin
  foreach tab in array array['booking_proposals','quotes','invoices','payments','expenses'] loop
    for con in select c.conname from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
      where c.contype='f' and c.conrelid=format('public.%I',tab)::regclass and c.confrelid='auth.users'::regclass and a.attname='created_by' and cardinality(c.conkey)=1 loop
      execute format('alter table public.%I drop constraint %I',tab,con);
    end loop;
    execute format('alter table public.%I add constraint %I foreign key(created_by) references auth.users(id) on delete set null',tab,tab||'_created_by_fkey');
  end loop;
end $$;

-- Called only by the admin-user-management Edge Function with the service role,
-- after it has verified the caller's session. Rules are checked again here, and
-- the change and its audit entry are saved in one transaction.
create or replace function public.admin_apply_account_action(p_actor uuid,p_target uuid,p_action text,p_dry_run boolean default false)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare target public.profiles; confirmed timestamptz; owns_business boolean;
begin
  if p_action is null or p_action not in ('suspend','restore','remove','delete') then raise exception 'Choose a valid account action.'; end if;
  -- Locking every administrator row stops two admins removing each other at once.
  perform 1 from public.profiles where platform_role='admin' order by id for update;
  if not exists(select 1 from public.profiles where id=p_actor and platform_role='admin' and not account_suspended and account_removed_at is null) then
    raise exception 'Platform administrator access is required.'; end if;
  if p_actor=p_target then raise exception 'You cannot suspend or remove your own account.'; end if;
  select * into target from public.profiles where id=p_target for update;
  if not found then raise exception 'That account could not be found.'; end if;
  if target.platform_role='admin' then
    if (select count(*) from public.profiles where platform_role='admin' and not account_suspended and account_removed_at is null)<=1 then
      raise exception 'This is the last platform administrator.'; end if;
    raise exception 'Administrator accounts cannot be managed from this page.';
  end if;
  if target.account_removed_at is not null then raise exception 'That account has already been removed.'; end if;
  select email_confirmed_at into confirmed from auth.users where id=p_target;
  owns_business:=exists(select 1 from public.businesses where owner_id=p_target);
  if p_action='delete' then
    if confirmed is not null then raise exception 'This user has verified their email. Use Remove instead.'; end if;
    if owns_business then raise exception 'This user owns a business. Use Remove instead, so its records are kept.'; end if;
  end if;
  if p_dry_run then return; end if;
  -- Permanent deletion runs through Supabase Auth, then admin_log_account_deletion.
  if p_action='delete' then raise exception 'Permanent deletion must go through Supabase Auth.'; end if;

  if p_action='suspend' then
    update public.profiles set account_suspended=true where id=p_target;
  elsif p_action='restore' then
    update public.profiles set account_suspended=false where id=p_target;
  elsif p_action='remove' then
    update public.profiles set account_suspended=true,account_removed_at=now(),full_name='',onboarding_draft='{}'::jsonb where id=p_target;
    update public.business_members set invite_status='revoked',invited_email=null where user_id=p_target;
    -- Records stay. The workspace just stops taking bookings and offers.
    update public.businesses set is_published=false,is_suspended=true where owner_id=p_target;
    delete from public.device_tokens where user_id=p_target;
    delete from public.notification_preferences where user_id=p_target;
    update public.job_offers set status='declined' where status='pending' and (business_id in (select id from public.businesses where owner_id=p_target)
      or job_post_id in (select id from public.job_posts where customer_id=p_target and status='open'));
    update public.job_posts set status='cancelled' where customer_id=p_target and status='open';
    update public.job_post_contacts set customer_name='Removed user',customer_email='',customer_phone='',exact_address=''
      where job_post_id in (select id from public.job_posts where customer_id=p_target);
  end if;
  if p_action in ('suspend','remove') then delete from auth.sessions where user_id=p_target; end if;

  insert into public.audit_logs(actor_id,action,entity_type,entity_id,metadata) values(p_actor,
    case p_action when 'suspend' then 'user.suspended' when 'restore' then 'user.reactivated' else 'user.removed' end,
    'user',p_target,jsonb_build_object('admin_id',p_actor,'target_user_id',p_target,'owned_business',owns_business));
end $$;
revoke all on function public.admin_apply_account_action(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.admin_apply_account_action(uuid,uuid,text,boolean) to service_role;

create or replace function public.admin_log_account_deletion(p_actor uuid,p_target uuid)
returns void language sql security definer set search_path=public,pg_temp as $$
  insert into public.audit_logs(actor_id,action,entity_type,entity_id,metadata)
  values(p_actor,'user.pending_account_permanently_deleted','user',p_target,jsonb_build_object('admin_id',p_actor,'target_user_id',p_target))
$$;
revoke all on function public.admin_log_account_deletion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_log_account_deletion(uuid,uuid) to service_role;

-- This project removes default table privileges. The Edge Functions run as
-- service_role, so they need them back explicitly. Browser roles are unchanged.
grant usage on schema public to service_role;
grant select,insert,update,delete on all tables in schema public to service_role;

create or replace function public.admin_list_users(search_term text default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.platform_role='admin') or not public.is_current_user_active() then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(user_rows) order by user_rows.created_at desc),'[]'::jsonb) into result from (
    select p.id as user_id,u.email,p.full_name,p.platform_role,p.account_suspended,p.account_removed_at,u.email_confirmed_at,u.last_sign_in_at,p.created_at,
      exists(select 1 from public.businesses b where b.owner_id=p.id) as owns_business
    from public.profiles p left join auth.users u on u.id=p.id
    where p.account_removed_at is null and (nullif(trim(search_term),'') is null
      or coalesce(p.full_name,'') ilike '%'||trim(search_term)||'%' or coalesce(u.email,'') ilike '%'||trim(search_term)||'%')
    order by p.created_at desc limit 500
  ) user_rows;
  return result;
end $$;

notify pgrst,'reload schema';
