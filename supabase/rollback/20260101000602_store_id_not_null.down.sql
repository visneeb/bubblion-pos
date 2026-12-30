-- ROLLBACK for M6C-1 step 1 (20260101000602_store_id_not_null.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after taking a fresh backup.
-- Prerequisites (checked below where possible):
--   * 605 (drop legacy_fill_store, settings.id) is rolled back first or never applied. 604 does not depend on this file.
--   * settings_pkey is the primary key on (store_id). After 605 the old shape cannot be reached from here: use a restore.
-- No data is modified and nothing is deleted: the primary key becomes UNIQUE (store_id) NULLS NOT DISTINCT again and
-- NOT NULL is dropped. LIMITATION: from then on a NULL store_id is possible again; only legacy_fill_store (still present
-- until 605) fills it on insert, and the M6B-2 composite foreign keys skip NULL store_id (MATCH SIMPLE).
-- One DO block = all-or-nothing. Afterwards: npx supabase migration repair --status reverted 20260101000602
do $down$
declare
  v_t text;
begin
  if (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p')
       is distinct from 'PRIMARY KEY (store_id)' then
    raise exception 'ROLLBACK_REFUSED: settings does not have PRIMARY KEY (store_id); nothing to roll back or a later step changed it';
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id' and not attisdropped) then
    raise exception 'ROLLBACK_REFUSED: settings.id is gone (605 applied); roll back 605 first or restore a backup';
  end if;

  alter table public.settings drop constraint settings_pkey;
  alter table public.settings add constraint settings_store_id_key unique nulls not distinct (store_id);
  foreach v_t in array array['categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'] loop
    execute format('alter table public.%I alter column store_id drop not null', v_t);
  end loop;
end $down$;
