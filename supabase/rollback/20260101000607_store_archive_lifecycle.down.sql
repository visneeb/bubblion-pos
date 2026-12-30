-- ROLLBACK for M6C-6 step 607 (20260101000607_store_archive_lifecycle.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. Removes the archive write guard, set_store_active and
-- find_order_by_request_key and restores the three-column my_stores(). REFUSES while any Store is archived: removing the
-- guard would silently make archived Stores writable again. Unarchive them first. No data is touched. One transaction, no CASCADE.
-- Afterwards: npx supabase migration repair --status reverted 20260101000607
set local lock_timeout = '10s';
do $m6c6r$
begin
  if not exists (select 1 from pg_trigger where tgname = 'require_store_active') then
    raise exception 'ROLLBACK_REFUSED: 607 is not applied';
  end if;
  if exists (select 1 from public.stores where not is_active) then
    raise exception 'ROLLBACK_REFUSED: a Store is archived; unarchive it first (the write guard would disappear)';
  end if;
end $m6c6r$;

do $m6c6s$
declare v_t text;
begin
  foreach v_t in array array['categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'] loop
    execute format('drop trigger require_store_active on public.%I', v_t);
  end loop;
end $m6c6s$;
drop function public.require_store_active();
drop function public.set_store_active(uuid, boolean);
drop function public.find_order_by_request_key(uuid, uuid);

drop function public.my_stores();
create function public.my_stores() returns table (store_id uuid, name text, role text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, m.role
    from public.store_members m
    join public.stores s on s.id = m.store_id
    join public.profiles p on p.id = m.user_id
   where m.user_id = auth.uid() and m.is_active and p.is_active
   order by s.name, s.id
$$;
revoke execute on function public.my_stores() from public, anon, authenticated, service_role;
grant execute on function public.my_stores() to authenticated;

do $m6c6t$
begin
  if exists (select 1 from pg_trigger where tgname = 'require_store_active')
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('require_store_active', 'set_store_active', 'find_order_by_request_key')) then
    raise exception 'POSTCHECK: rollback incomplete';
  end if;
end $m6c6t$;
