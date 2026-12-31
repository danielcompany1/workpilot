create schema t;
grant usage on schema t to public;
create function t.login(p text) returns void language sql security definer as $$ select set_config('request.jwt.claim.sub',coalesce((select id::text from auth.users where email=p),''),false) $$;
create function t.uid(p text) returns uuid language sql security definer as $$ select id from auth.users where email=p $$;
create function t.ok(p boolean,label text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAILED: %',label; end if; raise notice 'ok - %',label; end $$;
create function t.fails(cmd text,expected text,label text) returns void language plpgsql as $$ begin
  begin execute cmd; exception when others then
    if sqlerrm not like '%'||expected||'%' then raise exception 'FAILED: % (got: %)',label,sqlerrm; end if; raise notice 'ok - %',label; return; end;
  raise exception 'FAILED: % (no error)',label; end $$;
create function t.person(p_email text,p_name text,p_verified boolean default true) returns uuid language sql as $$
  insert into auth.users(email,raw_user_meta_data,email_confirmed_at) values(p_email,jsonb_build_object('full_name',p_name,'country_code','NG'),case when p_verified then now() end) returning id $$;
create function t.shop(p_owner text,p_name text,p_service text,p_city text,p_available boolean) returns uuid language plpgsql as $$ declare b uuid; begin
  insert into public.businesses(owner_id,name,slug,category,country_code,service_model,is_published) values(t.uid(p_owner),p_name,lower(replace(p_name,' ','-')),p_service,'NG','both',true) returning id into b;
  insert into public.services(business_id,name,price_type,duration_minutes) values(b,p_service,'quote',45);
  perform t.login(p_owner);
  perform public.save_provider_job_settings(b,p_available,(select array_agg(category_id) from public.service_category_aliases where alias=lower(p_service)),jsonb_build_array(jsonb_build_object('city_id',p_city)));
  return b; end $$;
create function t.job(p_service text,p_city text,p_text text) returns jsonb language sql as $$ select jsonb_build_object('category_id',p_service,'city_id',p_city,'area','Oke Fia','description',p_text,'budget_minor',500000,'name','Ada Secretname','phone','+2348031234567','address','12 Hidden Street, Osogbo') $$;
