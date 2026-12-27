-- ROLLBACK for M6B-1 (20260101000600_multi_store_expand.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after taking a fresh backup, and only while ALL of this holds:
--   * M6B-2 / M6C are not applied (they add constraints, policies and RPCs that depend on store_id);
--   * only Comic Square exists and every business row still belongs to it;
--   * store_members is EMPTY. Memberships are NEW data that this script would drop: export them first
--     (select * from public.store_members) or the script refuses.
-- Orders, stock movements, products etc. written after the migration are kept: only the new store_id columns,
-- the temporary trigger and the two new tables are removed. One DO block = all-or-nothing.
-- Afterwards mark the CLI history: npx supabase migration repair --status reverted 20260101000600 --local
do $down$
declare
  v_store constant uuid := '2529147c-41d1-47e6-a5f9-2f9468254d81';
  v_t text;
  v_n int;
begin
  if (select count(*) from public.stores) <> 1 or not exists (select 1 from public.stores where id = v_store) then
    raise exception 'ROLLBACK_REFUSED: expected exactly the Comic Square store; use a forward fix or a restore';
  end if;
  if exists (select 1 from public.store_members) then
    raise exception 'ROLLBACK_REFUSED: store_members has rows; export them first, then empty the table deliberately';
  end if;
  foreach v_t in array array['categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'] loop
    execute format('select count(*) from public.%I where store_id is distinct from %L', v_t, v_store) into v_n;
    if v_n <> 0 then
      raise exception 'ROLLBACK_REFUSED: % row(s) in % belong to another store or have no store', v_n, v_t;
    end if;
    execute format('drop trigger legacy_fill_store on public.%I', v_t);
    execute format('alter table public.%I drop column store_id', v_t);
  end loop;
  drop function public.legacy_fill_store();
  drop table public.store_members;
  drop table public.stores;
end
$down$;
