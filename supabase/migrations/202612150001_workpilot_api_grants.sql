-- Restore the API table privileges removed by the project's default-privilege
-- settings. Row-level security policies continue to constrain every row.
grant usage on schema public to anon,authenticated;
grant select on public.profiles,public.businesses,public.business_members,public.business_settings,public.services,public.bookings,public.booking_photos,public.jobs,public.customers,public.quotes,public.quote_items,public.invoices,public.invoice_items,public.payments,public.expenses,public.notifications,public.plans,public.plan_prices to authenticated;
grant select on public.plans,public.plan_prices to anon;
grant insert on public.services to authenticated;
grant update(status) on public.bookings to authenticated;
