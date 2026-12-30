-- ROLLBACK for M6E step 610 (20260101000610_member_management.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. Removes the last-Owner guard, the three member RPCs and the
-- stores audit columns, and restores the 604 adjust_stock and the 607 set_store_active. REFUSES while any Store holds archive audit
-- data (dropping the columns would silently erase who archived it). Memberships are not touched. One transaction, no CASCADE.
-- Afterwards: npx supabase migration repair --status reverted 20260101000610
set local lock_timeout = '10s';
do $m6er$
begin
  if not exists (select 1 from pg_trigger where tgname = 'keep_last_owner') then
    raise exception 'ROLLBACK_REFUSED: 610 is not applied';
  end if;
  if exists (select 1 from public.stores where archived_by is not null or archived_at is not null) then
    raise exception 'ROLLBACK_REFUSED: a Store holds archive audit data (archived_by / archived_at); export it first';
  end if;
end $m6er$;

drop trigger keep_last_owner on public.store_members;
drop function public.keep_last_owner();
drop function public.add_store_member(uuid, uuid, text);
drop function public.update_store_member(uuid, uuid, text, boolean);
drop function public.list_store_members(uuid);

create or replace function public.set_store_active(p_store_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;
  update public.stores set is_active = p_active where id = p_store_id;
  return jsonb_build_object('store_id', p_store_id, 'is_active', p_active);
end $$;

alter table public.stores drop column archived_by, drop column archived_at;

create or replace function public.adjust_stock(p_store_id uuid, p_variant_id uuid, p_mode text, p_quantity integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_before integer;
  v_after integer;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
  if p_mode not in ('add', 'remove', 'set') or p_quantity is null or p_quantity < 0
     or (p_mode <> 'set' and p_quantity = 0) then
    raise exception 'VALIDATION';
  end if;

  select stock into v_before from public.product_variants where id = p_variant_id and store_id = p_store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_after := case p_mode when 'add' then v_before + p_quantity
                         when 'remove' then v_before - p_quantity
                         else p_quantity end;
  if v_after < 0 then raise exception 'VALIDATION'; end if;

  update public.product_variants set stock = v_after where id = p_variant_id and store_id = p_store_id;
  insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, reason, performed_by)
  values (p_store_id, p_variant_id, 'adjust_' || p_mode, v_after - v_before, v_before, v_after, v_reason, auth.uid());
  return jsonb_build_object('variant_id', p_variant_id, 'stock', v_after);
end $$;

do $m6et$
begin
  if exists (select 1 from pg_trigger where tgname = 'keep_last_owner')
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('keep_last_owner', 'add_store_member', 'update_store_member', 'list_store_members'))
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stores'
                  and column_name in ('archived_by', 'archived_at')) then
    raise exception 'POSTCHECK: rollback incomplete';
  end if;
end $m6et$;
