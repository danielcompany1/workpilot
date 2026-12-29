alter table public.jobs
  add column if not exists job_type text not null default 'General',
  add column if not exists priority text not null default 'normal';

alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check
  check(status in ('scheduled','in_progress','on_hold','waiting_for_parts','waiting_for_customer','ready_for_review','completed','cancelled'));
alter table public.jobs drop constraint if exists jobs_priority_check;
alter table public.jobs add constraint jobs_priority_check
  check(priority in ('low','normal','high','urgent'));

create index if not exists jobs_business_status_start_idx on public.jobs(business_id,status,starts_at);

drop policy if exists jobs_read_member on public.jobs;
drop policy if exists jobs_read_assigned on public.jobs;
create policy jobs_read_assigned on public.jobs for select to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())
  ));

drop policy if exists jobs_insert_manager on public.jobs;
create policy jobs_insert_manager on public.jobs for insert to authenticated
  with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    and (service_id is null or exists(select 1 from public.services s where s.id=jobs.service_id and s.business_id=jobs.business_id))
    and (customer_id is null or exists(select 1 from public.customers c where c.id=jobs.customer_id and c.business_id=jobs.business_id)));

drop policy if exists jobs_update_manager on public.jobs;
drop policy if exists jobs_update_assigned on public.jobs;
create policy jobs_update_assigned on public.jobs for update to authenticated
  using(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())
  ))
  with check(public.is_current_user_active() and (
    public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    or exists(select 1 from public.job_assignments a where a.job_id=jobs.id and a.business_id=jobs.business_id and a.user_id=auth.uid())
  ));

drop policy if exists jobs_delete_manager on public.jobs;
create policy jobs_delete_manager on public.jobs for delete to authenticated
  using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));

drop policy if exists job_assignments_read_member on public.job_assignments;
create policy job_assignments_read_member on public.job_assignments for select to authenticated
  using(public.is_business_member(business_id));
drop policy if exists job_assignments_insert_manager on public.job_assignments;
create policy job_assignments_insert_manager on public.job_assignments for insert to authenticated
  with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    and exists(select 1 from public.jobs j where j.id=job_assignments.job_id and j.business_id=job_assignments.business_id));
drop policy if exists job_assignments_update_manager on public.job_assignments;
create policy job_assignments_update_manager on public.job_assignments for update to authenticated
  using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]))
  with check(public.has_business_role(business_id,array['owner','manager']::public.business_role[])
    and exists(select 1 from public.jobs j where j.id=job_assignments.job_id and j.business_id=job_assignments.business_id));
drop policy if exists job_assignments_delete_manager on public.job_assignments;
create policy job_assignments_delete_manager on public.job_assignments for delete to authenticated
  using(public.has_business_role(business_id,array['owner','manager']::public.business_role[]));

-- API privileges are separate from the row policies above. Managers can create and
-- delete jobs; authenticated members can change only the status column, and RLS
-- still limits that update to managers or staff assigned to the job.
grant usage on schema public to authenticated;
revoke all on public.jobs from public,anon,authenticated;
grant select,insert,delete on public.jobs to authenticated;
grant update(status) on public.jobs to authenticated;
revoke all on public.job_assignments from public,anon,authenticated;
grant select,insert,update,delete on public.job_assignments to authenticated;
