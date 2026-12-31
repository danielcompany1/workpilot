\set ON_ERROR_STOP on
\i tests/db/helpers.sql
select t.person('admin@x.ng','Admin'),t.person('pending@x.ng','Pending',false),t.person('plain@x.ng','Plain'),t.person('owner@x.ng','Owner'),t.person('pendown@x.ng','Pend Owner',false),t.person('staff@x.ng','Staff',false);
update public.profiles set platform_role='admin' where id=t.uid('admin@x.ng');
select t.shop('owner@x.ng','Owner Shop','Barber','ng-osun-osogbo',true) as shop \gset
insert into public.businesses(owner_id,name,slug,category,country_code,service_model) values(t.uid('pendown@x.ng'),'Pend Shop','pend-shop','Barber','NG','both');
insert into public.business_members(business_id,user_id,role) values(:'shop',t.uid('staff@x.ng'),'staff');
insert into public.invoices(business_id,number,currency,subtotal_minor,created_by) values(:'shop','INV-1','NGN',1000,t.uid('staff@x.ng'));
insert into public.payments(business_id,amount_minor,currency,method,created_by) values(:'shop',500,'NGN','cash',t.uid('owner@x.ng'));
insert into public.expenses(business_id,category,description,amount_minor,currency,spent_on,created_by) values(:'shop','Fuel','Fuel',5,'NGN',now(),t.uid('staff@x.ng'));
insert into auth.sessions(user_id) select id from auth.users;
create function t.act(who text,target text,action text,dry boolean default false) returns void language sql as $$ select public.admin_apply_account_action(t.uid(who),t.uid(target),action,dry) $$;

set role authenticated; select t.login('plain@x.ng');
select t.fails($$select public.admin_apply_account_action(auth.uid(),auth.uid(),'suspend')$$,'permission denied','browser users cannot call the action function');
select t.fails('select public.admin_list_users()','Administrator access','non-admin cannot list users');
reset role;
set role service_role;
select t.fails($$select t.act('plain@x.ng','owner@x.ng','suspend')$$,'administrator access','non-admin is refused');
select t.fails($$select t.act('admin@x.ng','admin@x.ng','remove')$$,'your own account','admin cannot remove themselves');
select t.fails($$select t.act('admin@x.ng','plain@x.ng','delete',true)$$,'Use Remove instead','verified user cannot be hard-deleted');
select t.fails($$select t.act('admin@x.ng','pendown@x.ng','delete',true)$$,'owns a business','unverified business owner cannot be hard-deleted');
select t.act('admin@x.ng','pending@x.ng','delete',true);
reset role;
delete from auth.users where email='pending@x.ng';
select t.ok(not exists(select 1 from public.profiles where full_name='Pending'),'pending user and profile are gone');
delete from auth.users where email='staff@x.ng';
select t.ok((select created_by is null from public.invoices where number='INV-1') and (select count(*) from public.expenses)=1,'invoices and expenses survive when their creator is deleted');
select t.fails($$delete from auth.users where email='owner@x.ng'$$,'violates','database refuses to hard-delete a business owner');

select t.act('admin@x.ng','owner@x.ng','suspend');
set role authenticated; select t.login('owner@x.ng');
select t.ok((select count(*) from public.invoices)=0 and (select count(*) from public.businesses)=0,'suspended user loses API data access at once');
select t.fails('select public.get_my_jobs()','suspended','suspended user cannot use job functions');
reset role;
select t.ok(not exists(select 1 from auth.sessions where user_id=t.uid('owner@x.ng')),'suspension ends sessions');
select t.act('admin@x.ng','owner@x.ng','restore');
set role authenticated; select t.login('owner@x.ng'); select t.ok((select count(*) from public.invoices)=1,'reactivated user has access again'); reset role;
select t.act('admin@x.ng','plain@x.ng','remove');
select t.act('admin@x.ng','owner@x.ng','remove');
select t.ok((select count(*) from public.invoices where business_id=:'shop')=1 and (select count(*) from public.payments where business_id=:'shop')=1,'removed owner: invoices and payments are kept');
select t.ok((select full_name='' and account_removed_at is not null from public.profiles where id=t.uid('owner@x.ng')),'removed owner: name is cleared');
select t.ok((select is_suspended and not is_published from public.businesses where id=:'shop'),'removed owner: workspace is closed');
select t.fails($$select t.act('admin@x.ng','owner@x.ng','remove')$$,'already been removed','second removal is refused');
select t.ok((select count(*) from public.audit_logs where actor_id=t.uid('admin@x.ng') and entity_type='user')=4,'four actions are in the audit log');
select t.login('admin@x.ng'); select t.ok(jsonb_array_length(public.admin_list_users())=2,'user list excludes removed accounts');
