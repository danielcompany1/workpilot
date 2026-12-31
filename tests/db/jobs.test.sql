\set ON_ERROR_STOP on
\i tests/db/helpers.sql
select t.person('ada@x.ng','Ada'),t.person('yes@x.ng','Yes'),t.person('no@x.ng','No'),t.person('abj@x.ng','Abj'),t.person('pipe@x.ng','Pipe'),t.person('new@x.ng','New',false);
select t.shop('yes@x.ng','Yes Cuts','Barbing','ng-osun-osogbo',true),t.shop('no@x.ng','No Cuts','Barber','ng-osun-osogbo',false),
 t.shop('abj@x.ng','Abuja Cuts','Barber','ng-fct-abuja',true),t.shop('pipe@x.ng','Osogbo Pipes','Plumbing','ng-osun-osogbo',true);

select t.login('new@x.ng');
select t.fails($$select public.create_job_post(t.job('barber','ng-osun-osogbo','I need a clean low cut at home'))$$,'Verify your email','unverified customer cannot publish');
select t.login('ada@x.ng');
select t.fails($$select public.create_job_post(t.job('barber','ng-osun-osogbo','Call me on 0803 123 4567 for a hair cut'))$$,'Remove phone numbers','phone number in public text is rejected');
select public.create_job_post(t.job('barber','ng-osun-osogbo','I need a clean low cut at home')) as r \gset
select (:'r'::jsonb->>'id') as job \gset
select t.ok((:'r'::jsonb->>'matched')::int=1,'exactly one provider matched');
select t.ok((select array_agg(b.name) from public.job_alerts a join public.businesses b on b.id=a.business_id)=array['Yes Cuts'],'only the available Osogbo barber is alerted');
select t.ok((select count(*) from public.notifications where type='job.nearby')=1,'one in-app alert');
select public.alert_matching_providers(:'job');
select t.ok((select count(*) from public.job_alerts)=1 and (select count(*) from public.job_alert_deliveries)=1,'running matching again sends no second alert');
select t.ok((select count(*) from public.claim_job_alert_emails(50))=1 and (select count(*) from public.claim_job_alert_emails(50))=0,'email is claimed only once');
select t.fails($$select public.create_job_post(t.job('barber','ng-osun-osogbo','I need a clean low cut at home'))$$,'already have this job','duplicate open job is rejected');

-- Privacy, as an anonymous visitor and as an unrelated provider.
set role anon; select t.login('nobody');
select t.ok(public.list_open_jobs()::text !~* 'secretname|8031234567|ada@x|hidden street|customer','feed exposes no private details');
select t.ok(public.get_public_job(:'job')::text !~* 'secretname|8031234567|ada@x|hidden street|customer','job page exposes no private details');
select t.fails('select * from public.job_post_contacts','permission denied','anonymous cannot read the contacts table');
select t.fails('select * from public.job_posts','permission denied','anonymous cannot read the job table');
select t.fails(format('select public.get_job_contact(%L)',:'job'),'permission denied','anonymous cannot call the contact function');
select t.ok(jsonb_array_length(public.list_open_jobs('barbing'))=1 and jsonb_array_length(public.list_open_jobs('plumb'))=0,'search treats barbing as barber');
select t.ok(jsonb_array_length(public.list_open_jobs(null,'barber','ng-fct-abuja'))=0,'city filter works');
reset role;
set role authenticated; select t.login('pipe@x.ng');
select t.fails('select * from public.job_post_contacts','permission denied','signed-in user cannot read the contacts table');
select t.ok(public.get_job_contact(:'job') is null,'unrelated provider gets no contact');
reset role;

select id as yes from public.businesses where name='Yes Cuts' \gset
select id as abj from public.businesses where name='Abuja Cuts' \gset
set role authenticated;
select t.login('yes@x.ng');
select t.ok(public.count_unread_nearby_jobs(:'yes')=1,'unread count is 1');
select t.ok(jsonb_array_length(public.get_nearby_jobs(:'yes'))=1,'nearby tab lists the job');
select public.mark_nearby_jobs_seen(:'yes');
select t.ok(public.count_unread_nearby_jobs(:'yes')=0,'unread count clears');
select public.save_job_offer(:'job',:'yes',400000,'I can come this evening',now()+interval '5 hours') as o1 \gset
select public.save_job_offer(:'job',:'yes',350000,'I can come a little earlier',now()+interval '4 hours') as o1b \gset
select t.ok(:'o1'=:'o1b','a second offer edits the first');
select public.withdraw_job_offer(:'job',:'yes');
select public.save_job_offer(:'job',:'yes',350000,'I can come after all',now()+interval '4 hours');
select t.fails(format('select public.save_job_offer(%L,%L,1,%L,now()+interval ''1 hour'')',:'job',:'abj','not my business'),'Only an owner','cannot offer for another business');
select t.ok(public.get_job_contact(:'job') is null,'contact stays hidden before acceptance');
select t.login('abj@x.ng');
select public.save_job_offer(:'job',:'abj',300000,'I am travelling to Osogbo',now()+interval '6 hours') as o2 \gset
select t.fails(format('select public.accept_job_offer(%L)',:'o2'),'not found','provider cannot accept an offer');
select t.login('ada@x.ng');
select public.accept_job_offer(:'o1');
select t.fails(format('select public.accept_job_offer(%L)',:'o2'),'no longer open','second accept is refused');
reset role;
select t.ok((select status from public.job_posts where id=:'job')='taken','job is taken');
select t.ok((select status from public.job_offers where id=:'o2')='declined','other offers are closed');
select t.ok((select count(*) from public.bookings where business_id=:'yes' and status='accepted' and service_id is not null)=1,'booking created with the provider service');
select t.ok((select count(*) from public.jobs where business_id=:'yes')=1,'calendar job created');
select t.fails(format('update public.job_offers set status=''accepted'' where id=%L',:'o2'),'job_offers_one_accepted_idx','database refuses two accepted offers');
set role authenticated;
select t.login('yes@x.ng'); select t.ok(public.get_job_contact(:'job')->>'phone'='+2348031234567','accepted provider sees contact');
select t.login('abj@x.ng'); select t.ok(public.get_job_contact(:'job') is null,'losing provider does not');
select t.login('yes@x.ng'); update public.bookings set status='completed' where business_id=:'yes';
select t.login('ada@x.ng'); select public.rate_job(:'job',5);
select t.ok(public.get_my_jobs()->0->>'status'='completed','finishing the booking completes the job');
-- No match, then nearby cities.
select public.create_job_post(t.job('barber','ng-osun-ede','Two boys need a hair cut on Saturday')) as r2 \gset
select t.ok((:'r2'::jsonb->>'matched')::int=0,'no match is reported honestly');
select t.ok(public.include_nearby_cities((:'r2'::jsonb->>'id')::uuid)=1,'nearby cities reaches the Osogbo barber');
reset role;
update public.job_posts set expires_at=now()-interval '1 minute' where id=(:'r2'::jsonb->>'id')::uuid;
set role authenticated;
select t.ok(public.get_public_job((:'r2'::jsonb->>'id')::uuid)->>'status'='expired' and jsonb_array_length(public.list_open_jobs())=0,'expired job leaves the feed at once');
select public.repost_job_post((:'r2'::jsonb->>'id')::uuid);
select t.ok(jsonb_array_length(public.list_open_jobs())=1,'expired job can be reposted');
reset role;
-- 50 posts in one day: 10 customers, 5 each. Then one customer passes the limit.
do $$ declare c int; n int; begin for c in 1..10 loop perform t.person('c'||c||'@x.ng','C'||c); perform t.login('c'||c||'@x.ng');
  for n in 1..5 loop perform public.create_job_post(t.job('barber','ng-osun-osogbo','Customer '||c||' needs hair cut number '||n)); end loop; end loop; end $$;
select t.ok((select count(*) from public.job_posts where description like 'Customer %')=50,'50 posts in one day are saved');
select t.ok((select count(*) from public.job_alerts a join public.job_posts j on j.id=a.job_post_id where j.description like 'Customer %')=50
  and (select count(distinct business_id) from public.job_alerts a join public.job_posts j on j.id=a.job_post_id where j.description like 'Customer %')=1,'50 posts send exactly 50 alerts, all to the right barber');
select list->19->>'id' as last_id,list->19->>'published_at' as last_at,jsonb_array_length(list) as n from (select public.list_open_jobs() as list) x \gset
select t.ok(:n=20,'feed loads 20 at a time');
select t.ok(not exists(select 1 from jsonb_array_elements(public.list_open_jobs(p_before=>:'last_at',p_before_id=>:'last_id')) a join jsonb_array_elements(public.list_open_jobs()) b on a->>'id'=b->>'id'),'second page does not repeat the first');
do $$ declare n int; begin perform t.login('c1@x.ng'); for n in 6..10 loop perform public.create_job_post(t.job('barber','ng-osun-osogbo','Customer one again, request '||n)); end loop; end $$;
select t.fails($$select public.create_job_post(t.job('barber','ng-osun-osogbo','Customer one, eleventh request today'))$$,'limit of 10','eleventh post in a day by one customer is blocked');
-- Reporting and admin removal.
select id as bad from public.job_posts where description like 'Customer 2 %' limit 1 \gset
select t.login('c3@x.ng'); select public.report_job_post(:'bad','This looks like spam');
select t.fails('select public.admin_remove_job_post('''||:'bad'||''')','Administrator access','non-admin cannot remove a job');
update public.profiles set platform_role='admin' where id=t.uid('c4@x.ng'); select t.login('c4@x.ng');
select t.ok(jsonb_array_length(public.admin_list_reported_jobs())=1,'admin sees the report');
select public.admin_remove_job_post(:'bad');
select t.ok(public.get_public_job(:'bad') is null,'removed job is gone from the site');
-- All three countries are available, with the right currency.
select t.ok((select count(distinct state) from public.service_cities where country_code='US')=51 and (select count(*) from public.service_cities where country_code='GB')>=50,'every US state and 50+ UK cities are listed');
select t.person('uk@x.ng','Uk'),t.person('us@x.ng','Us');
select t.login('uk@x.ng'); select public.create_job_post(t.job('plumber','gb-england-london','Kitchen tap is leaking and needs fixing')||'{"phone":"+447123456789"}');
select t.login('us@x.ng'); select public.create_job_post(t.job('plumber','us-ohio-columbus','Kitchen sink is blocked and needs clearing')||'{"phone":"+12125550123"}');
select t.ok((select string_agg(currency,',' order by currency) from public.job_posts where category_id='plumber')='GBP,USD','UK jobs use pounds and US jobs use dollars');
