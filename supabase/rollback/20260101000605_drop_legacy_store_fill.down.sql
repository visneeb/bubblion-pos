-- ROLLBACK for M6C-1 step 605 (20260101000605_drop_legacy_store_fill.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. Re-creates legacy_fill_store, its triggers and settings.id.
-- LIMITATION: settings.id returns at the END of the table (column order differs from the original); every existing row gets id = true.
-- No data is deleted. One transaction. Afterwards: npx supabase migration repair --status reverted 20260101000605
set local lock_timeout = '10s';
CREATE OR REPLACE FUNCTION public.legacy_fill_store()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  declare
    v_ids uuid[];
  begin
    if new.store_id is not null then
      return new;
    end if;
    select array_agg(id) into v_ids from (select id from public.stores limit 2) s;
    if coalesce(cardinality(v_ids), 0) <> 1 then
      raise exception 'NO_STORE_CONTEXT';
    end if;
    new.store_id := v_ids[1];
    return new;
  end
  $function$
;
revoke execute on function public.legacy_fill_store() from public, anon, authenticated, service_role;
grant execute on function public.legacy_fill_store() to service_role;  -- the pre-605 ACL (postgres + service_role)
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.categories FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.order_items FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.product_variants FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.products FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.settings FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
CREATE TRIGGER legacy_fill_store BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION legacy_fill_store();
alter table public.settings add column id boolean not null default true;
alter table public.settings add constraint settings_id_check check (id);
