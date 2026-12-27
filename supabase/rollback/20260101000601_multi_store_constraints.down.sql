-- ROLLBACK for M6B-2 (20260101000601_multi_store_constraints.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after taking a fresh backup, and only while ALL of this holds:
--   * M6C is not applied (it assumes these constraints);
--   * only Comic Square exists (restoring GLOBAL name / SKU uniqueness could fail or lose protection otherwise);
--   * store_members is untouched by this script, and settings holds exactly one row.
-- Data is never modified: this only drops the composite keys / per-store rules and restores the M6B-1 shape
-- (global category-name and SKU uniqueness, the singleton settings PRIMARY KEY (id)).
-- One DO block = all-or-nothing. Afterwards: npx supabase migration repair --status reverted 20260101000601
do $down$
declare
  v_store constant uuid := '2529147c-41d1-47e6-a5f9-2f9468254d81';
begin
  if (select count(*) from public.stores) <> 1 or not exists (select 1 from public.stores where id = v_store) then
    raise exception 'ROLLBACK_REFUSED: expected exactly the Comic Square store; use a forward fix or a restore';
  end if;
  if (select count(*) from public.settings) <> 1 or not exists (select 1 from public.settings where id) then
    raise exception 'ROLLBACK_REFUSED: settings must hold exactly one row with id = true';
  end if;
  if exists (select 1 from public.categories group by name having count(*) > 1)
     or exists (select 1 from public.categories group by lower(btrim(name)) having count(*) > 1)
     or exists (select 1 from public.product_variants group by sku having count(*) > 1)
     or exists (select 1 from public.product_variants group by upper(btrim(sku)) having count(*) > 1) then
    raise exception 'ROLLBACK_REFUSED: category names or SKUs are not globally unique any more';
  end if;

  alter table public.stock_movements drop constraint stock_movements_store_order_item_fkey;
  alter table public.stock_movements drop constraint stock_movements_store_variant_fkey;
  alter table public.order_items drop constraint order_items_store_variant_fkey;
  alter table public.order_items drop constraint order_items_store_order_fkey;
  alter table public.product_variants drop constraint product_variants_store_product_fkey;
  alter table public.products drop constraint products_store_category_fkey;

  alter table public.order_items drop constraint order_items_store_id_id_key;
  alter table public.orders drop constraint orders_store_id_id_key;
  alter table public.product_variants drop constraint product_variants_store_id_id_key;
  alter table public.products drop constraint products_store_id_id_key;
  alter table public.categories drop constraint categories_store_id_id_key;

  drop index public.product_variants_sku_ci_key;
  create unique index product_variants_sku_ci_key on public.product_variants (upper(btrim(sku)));
  alter table public.product_variants add constraint product_variants_sku_key unique (sku);
  drop index public.categories_name_ci_key;
  create unique index categories_name_ci_key on public.categories (lower(btrim(name)));
  alter table public.categories add constraint categories_name_key unique (name);

  alter table public.settings drop constraint settings_store_id_key;
  alter table public.settings add constraint settings_pkey primary key (id);
end
$down$;
