-- Additive security hardening. This migration does not delete or rewrite business
-- records. Cross-business finance references that already exist are reported in
-- SECURITY_DEPLOYMENT.md and remain subject to a manual review.

-- Assignment checks must prove that the assigned user is an active member of the
-- same workspace. The caller may check themselves or, as a manager, a teammate.
create or replace function public.is_active_business_member(target_business uuid, target_user uuid)
returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists (
    select 1
    from public.business_members m
    join public.profiles p on p.id=m.user_id
    join public.businesses b on b.id=m.business_id
    where m.business_id=target_business and m.user_id=target_user
      and m.invite_status='active'
      and not p.account_suspended and p.account_removed_at is null
      and not b.is_suspended and b.deleted_at is null
      and (target_user=auth.uid() or public.has_business_role(target_business,array['owner','manager']::public.business_role[]))
  )
$$;
revoke all on function public.is_active_business_member(uuid,uuid) from public,anon;
grant execute on function public.is_active_business_member(uuid,uuid) to authenticated;

drop policy if exists job_assignments_insert_manager on public.job_assignments;
create policy job_assignments_insert_manager on public.job_assignments for insert to authenticated
  with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    and exists(select 1 from public.jobs j where j.id=job_assignments.job_id and j.business_id=job_assignments.business_id)
    and public.is_active_business_member(business_id,user_id));

drop policy if exists job_assignments_update_manager on public.job_assignments;
create policy job_assignments_update_manager on public.job_assignments for update to authenticated
  using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]))
  with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    and exists(select 1 from public.jobs j where j.id=job_assignments.job_id and j.business_id=job_assignments.business_id)
    and public.is_active_business_member(business_id,user_id));

drop policy if exists jobs_read_assigned on public.jobs;
create policy jobs_read_assigned on public.jobs for select to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id
      and a.user_id=auth.uid() and public.is_active_business_member(jobs.business_id,a.user_id))
  ));

drop policy if exists jobs_update_assigned on public.jobs;
create policy jobs_update_assigned on public.jobs for update to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id
      and a.user_id=auth.uid() and public.is_active_business_member(jobs.business_id,a.user_id))
  ))
  with check(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id
      and a.user_id=auth.uid() and public.is_active_business_member(jobs.business_id,a.user_id))
  ));

drop policy if exists bookings_read_assigned on public.bookings;
create policy bookings_read_assigned on public.bookings for select to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or (assigned_to=auth.uid() and public.is_active_business_member(business_id,assigned_to))
  ));

drop policy if exists booking_photos_read_assigned on public.booking_photos;
create policy booking_photos_read_assigned on public.booking_photos for select to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.bookings b where b.id=booking_id and b.business_id=booking_photos.business_id
      and b.assigned_to=auth.uid() and public.is_active_business_member(b.business_id,b.assigned_to))
  ));

drop policy if exists booking_photo_files_read on storage.objects;
create policy booking_photo_files_read on storage.objects for select to authenticated
  using(public.is_current_user_active() and bucket_id='booking-photos' and (
    public.has_business_role((storage.foldername(name))[1]::uuid,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.bookings b where b.id=(storage.foldername(name))[2]::uuid
      and b.business_id=(storage.foldername(name))[1]::uuid and b.assigned_to=auth.uid()
      and public.is_active_business_member(b.business_id,b.assigned_to))
  ));

-- Composite foreign keys make tenant identity part of each finance relationship.
-- NOT VALID keeps historical records intact while enforcing all new or changed rows.
create unique index if not exists customers_business_id_id_security_uidx on public.customers(business_id,id);
create unique index if not exists quotes_business_id_id_security_uidx on public.quotes(business_id,id);
create unique index if not exists invoices_business_id_id_security_uidx on public.invoices(business_id,id);

do $$ begin
  if not exists(select 1 from pg_constraint where conname='quotes_customer_same_business_fk' and conrelid='public.quotes'::regclass) then
    alter table public.quotes add constraint quotes_customer_same_business_fk
      foreign key (business_id,customer_id) references public.customers(business_id,id) not valid;
  end if;
  if not exists(select 1 from pg_constraint where conname='invoices_customer_same_business_fk' and conrelid='public.invoices'::regclass) then
    alter table public.invoices add constraint invoices_customer_same_business_fk
      foreign key (business_id,customer_id) references public.customers(business_id,id) not valid;
  end if;
  if not exists(select 1 from pg_constraint where conname='invoices_quote_same_business_fk' and conrelid='public.invoices'::regclass) then
    alter table public.invoices add constraint invoices_quote_same_business_fk
      foreign key (business_id,quote_id) references public.quotes(business_id,id) not valid;
  end if;
  if not exists(select 1 from pg_constraint where conname='payments_customer_same_business_fk' and conrelid='public.payments'::regclass) then
    alter table public.payments add constraint payments_customer_same_business_fk
      foreign key (business_id,customer_id) references public.customers(business_id,id) not valid;
  end if;
  if not exists(select 1 from pg_constraint where conname='payments_invoice_same_business_fk' and conrelid='public.payments'::regclass) then
    alter table public.payments add constraint payments_invoice_same_business_fk
      foreign key (business_id,invoice_id) references public.invoices(business_id,id) not valid;
  end if;
end $$;

-- Protect derived paid totals and payment-driven statuses from browser writes.
create or replace function public.calculate_quote_total()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.subtotal_minor<0 or new.tax_minor<0 or new.subtotal_minor>9000000000000 or new.tax_minor>9000000000000 then
    raise exception 'Quote amounts are outside the supported range.' using errcode='23514';
  end if;
  new.total_minor:=new.subtotal_minor+new.tax_minor;
  return new;
end $$;
drop trigger if exists quotes_calculate_total on public.quotes;
create trigger quotes_calculate_total before insert or update of subtotal_minor,tax_minor,total_minor on public.quotes
  for each row execute function public.calculate_quote_total();

create or replace function public.guard_invoice_payment_fields()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.subtotal_minor<0 or new.tax_minor<0 or new.subtotal_minor>9000000000000 or new.tax_minor>9000000000000 then
    raise exception 'Invoice amounts are outside the supported range.' using errcode='23514';
  end if;
  new.total_minor:=new.subtotal_minor+new.tax_minor;
  if current_setting('workpilot.payment_recalc',true)='on' then return new; end if;
  if tg_op='INSERT' then
    if new.amount_paid_minor<>0 or new.status in ('part_paid','paid') then
      raise exception 'Invoice payment totals are calculated from recorded payments.' using errcode='42501';
    end if;
  else
    if new.amount_paid_minor is distinct from old.amount_paid_minor
        or (new.status is distinct from old.status and (new.status in ('part_paid','paid') or old.status in ('part_paid','paid'))) then
      raise exception 'Invoice payment totals and payment status are calculated from recorded payments.' using errcode='42501';
    end if;
    if old.status in ('paid','part_paid') then
      new.status:=case when new.total_minor>0 and new.amount_paid_minor>=new.total_minor then 'paid'
        when new.amount_paid_minor>0 then 'part_paid' else 'sent' end;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists invoices_guard_payment_fields on public.invoices;
create trigger invoices_guard_payment_fields before insert or update on public.invoices
  for each row execute function public.guard_invoice_payment_fields();

create or replace function public.refresh_invoice_paid_total()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare affected uuid; affected_business uuid; paid_total bigint; invoice_total bigint; current_status text;
begin
  perform set_config('workpilot.payment_recalc','on',true);
  if tg_op in ('UPDATE','DELETE') and old.invoice_id is not null then
    affected:=old.invoice_id; affected_business:=old.business_id;
    select coalesce(sum(p.amount_minor),0) into paid_total from public.payments p
      where p.invoice_id=affected and p.business_id=affected_business and p.status='received';
    select i.total_minor,i.status into invoice_total,current_status from public.invoices i
      where i.id=affected and i.business_id=affected_business;
    if found then update public.invoices set amount_paid_minor=paid_total,
      status=case when invoice_total>0 and paid_total>=invoice_total then 'paid'
        when paid_total>0 then 'part_paid' when current_status in ('paid','part_paid') then 'sent' else current_status end
      where id=affected and business_id=affected_business; end if;
  end if;
  if tg_op in ('INSERT','UPDATE') and new.invoice_id is not null then
    affected:=new.invoice_id; affected_business:=new.business_id;
    select coalesce(sum(p.amount_minor),0) into paid_total from public.payments p
      where p.invoice_id=affected and p.business_id=affected_business and p.status='received';
    select i.total_minor,i.status into invoice_total,current_status from public.invoices i
      where i.id=affected and i.business_id=affected_business;
    if found then update public.invoices set amount_paid_minor=paid_total,
      status=case when invoice_total>0 and paid_total>=invoice_total then 'paid'
        when paid_total>0 then 'part_paid' when current_status in ('paid','part_paid') then 'sent' else current_status end
      where id=affected and business_id=affected_business; end if;
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

-- Column grants complement RLS and the trigger: normal invoice editors cannot
-- provide the calculated payment balance themselves.
revoke insert,update on public.invoices from authenticated;
grant insert(business_id,customer_id,quote_id,number,status,currency,subtotal_minor,tax_minor,total_minor,issued_at,due_at,notes,pdf_path,created_by)
  on public.invoices to authenticated;
grant update(customer_id,quote_id,number,status,currency,subtotal_minor,tax_minor,total_minor,issued_at,due_at,notes,pdf_path)
  on public.invoices to authenticated;

-- Serialize competing booking submissions per business and reject overlaps in
-- the database transaction, so concurrent Edge Function requests cannot both win.
alter table public.bookings add column if not exists ends_at timestamptz;
update public.bookings b set ends_at=b.preferred_at+make_interval(mins=>coalesce(s.duration_minutes,60))
  from (select id,business_id,service_id,preferred_at from public.bookings) source
  left join public.services s on s.id=source.service_id and s.business_id=source.business_id
  where b.id=source.id and (b.ends_at is null or b.ends_at<=b.preferred_at);
update public.bookings set ends_at=preferred_at+interval '1 hour' where ends_at is null or ends_at<=preferred_at;
alter table public.bookings alter column ends_at set not null;
alter table public.bookings add constraint bookings_slot_end_after_start_check check(ends_at>preferred_at);
create index if not exists bookings_business_slot_idx on public.bookings(business_id,preferred_at,ends_at);

create or replace function public.check_booking_rate_limit(p_key text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare allowed boolean;
begin
  insert into public.booking_rate_limits(key,window_start,request_count) values(p_key,now(),1)
  on conflict(key) do update set
    window_start=case when public.booking_rate_limits.window_start<now()-interval '15 minutes' then now() else public.booking_rate_limits.window_start end,
    request_count=case when public.booking_rate_limits.window_start<now()-interval '15 minutes' then 1 else public.booking_rate_limits.request_count+1 end;
  select request_count<=8 into allowed from public.booking_rate_limits where key=p_key;
  return allowed;
end $$;
revoke all on function public.check_booking_rate_limit(text) from public,anon,authenticated;
grant execute on function public.check_booking_rate_limit(text) to service_role;

create or replace function public.guard_booking_slot()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare duration_minutes integer;
begin
  if new.service_id is null then
    duration_minutes:=60;
  else
    select s.duration_minutes into duration_minutes from public.services s
      where s.id=new.service_id and s.business_id=new.business_id;
    if duration_minutes is null then raise exception 'Choose a service from this business.' using errcode='23503'; end if;
  end if;
  new.ends_at:=new.preferred_at+make_interval(mins=>duration_minutes);
  if new.status in ('pending','accepted') then
    perform pg_advisory_xact_lock(hashtextextended(new.business_id::text,0));
    if exists(select 1 from public.bookings b where b.business_id=new.business_id
      and b.status in ('pending','accepted') and b.id is distinct from new.id
      and b.preferred_at<new.ends_at and b.ends_at>new.preferred_at) then
      raise exception 'That time is no longer available. Choose another time.' using errcode='23P01';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists bookings_guard_slot on public.bookings;
create trigger bookings_guard_slot before insert or update of business_id,service_id,preferred_at,status on public.bookings
  for each row execute function public.guard_booking_slot();

-- Require an active platform administrator for every admin security-definer
-- operation, including controls that were created before account suspension.
create or replace function public.admin_list_businesses(search_term text default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(business_rows)),'[]'::jsonb) into result from (
    select b.id,b.name,b.slug,b.country_code,b.category,b.is_published,b.is_suspended,b.deleted_at,b.created_at,
      u.email as owner_email,p.name as plan_name,s.status as subscription_status
    from public.businesses b join auth.users u on u.id=b.owner_id
    left join public.subscriptions s on s.business_id=b.id left join public.plans p on p.id=s.plan_id
    where nullif(trim(search_term),'') is null or b.name ilike '%'||trim(search_term)||'%'
      or b.slug ilike '%'||trim(search_term)||'%' or u.email ilike '%'||trim(search_term)||'%'
    order by b.created_at desc limit 200
  ) business_rows;
  return result;
end $$;

create or replace function public.admin_set_business_published(target_business uuid,published boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  if published and exists(select 1 from public.businesses where id=target_business and deleted_at is not null) then
    raise exception 'Restore the archived business before activating its booking page.'; end if;
  update public.businesses set is_published=published where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
    values(target_business,auth.uid(),case when published then 'business.published' else 'business.unpublished' end,'business',target_business,jsonb_build_object('is_published',published));
end $$;

create or replace function public.admin_set_business_suspension(target_business uuid,suspended boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  if not suspended and exists(select 1 from public.businesses where id=target_business and deleted_at is not null) then
    raise exception 'Restore the archived business before reactivating access.'; end if;
  update public.businesses set is_suspended=suspended where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
    values(target_business,auth.uid(),case when suspended then 'business.suspended' else 'business.reactivated' end,'business',target_business,jsonb_build_object('is_suspended',suspended));
end $$;

create or replace function public.admin_archive_business(target_business uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  update public.businesses set is_published=false,is_suspended=true,deleted_at=now() where id=target_business and deleted_at is null;
  if not found then raise exception 'Business was not found or is already archived.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
    values(target_business,auth.uid(),'business.archived','business',target_business,jsonb_build_object('is_published',false,'is_suspended',true,'recoverable',true));
end $$;

create or replace function public.admin_restore_business(target_business uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  update public.businesses set deleted_at=null,is_suspended=false,is_published=false where id=target_business and deleted_at is not null;
  if not found then raise exception 'Archived business was not found.'; end if;
  insert into public.audit_logs(business_id,actor_id,action,entity_type,entity_id,metadata)
    values(target_business,auth.uid(),'business.restored','business',target_business,jsonb_build_object('is_published',false,'is_suspended',false));
end $$;

create or replace function public.admin_set_plan_price(plan_code text,target_country public.country_code,monthly_minor bigint,yearly_minor bigint,booking_limit integer,customer_limit integer,staff_limit integer)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare target_plan uuid; expected_currency text;
begin
  if not public.is_current_user_active() or not exists(select 1 from public.profiles where id=auth.uid() and platform_role='admin') then
    raise exception 'Administrator access is required.' using errcode='42501'; end if;
  yearly_minor:=coalesce(yearly_minor,monthly_minor*12);
  if monthly_minor is null or monthly_minor<0 or monthly_minor>9000000000000 or yearly_minor<0 or yearly_minor>9000000000000
      or booking_limit<0 or customer_limit<0 or staff_limit<0 then
    raise exception 'Plan prices and limits must be zero or higher.'; end if;
  expected_currency:=case target_country when 'GB' then 'GBP' when 'US' then 'USD' else 'NGN' end;
  select id into target_plan from public.plans where code=plan_code and is_active;
  if target_plan is null then raise exception 'Active plan was not found.'; end if;
  insert into public.plan_prices(plan_id,country_code,currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit)
    values(target_plan,target_country,expected_currency,monthly_minor,yearly_minor,booking_limit,customer_limit,staff_limit)
    on conflict(plan_id,country_code) do update set currency=excluded.currency,monthly_minor=excluded.monthly_minor,
      yearly_minor=excluded.yearly_minor,booking_limit=excluded.booking_limit,customer_limit=excluded.customer_limit,staff_limit=excluded.staff_limit;
  insert into public.audit_logs(actor_id,action,entity_type,metadata)
    values(auth.uid(),'plan.price.updated','plan',jsonb_build_object('plan_code',plan_code,'country',target_country,'monthly_minor',monthly_minor,'yearly_minor',yearly_minor));
end $$;

revoke all on function public.admin_list_businesses(text) from public,anon;
revoke all on function public.admin_set_business_published(uuid,boolean) from public,anon;
revoke all on function public.admin_set_business_suspension(uuid,boolean) from public,anon;
revoke all on function public.admin_archive_business(uuid) from public,anon;
revoke all on function public.admin_restore_business(uuid) from public,anon;
revoke all on function public.admin_set_plan_price(text,public.country_code,bigint,bigint,integer,integer,integer) from public,anon;
grant execute on function public.admin_list_businesses(text) to authenticated;
grant execute on function public.admin_set_business_published(uuid,boolean) to authenticated;
grant execute on function public.admin_set_business_suspension(uuid,boolean) to authenticated;
grant execute on function public.admin_archive_business(uuid) to authenticated;
grant execute on function public.admin_restore_business(uuid) to authenticated;
grant execute on function public.admin_set_plan_price(text,public.country_code,bigint,bigint,integer,integer,integer) to authenticated;

notify pgrst,'reload schema';
