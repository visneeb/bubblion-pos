-- M6C-1 step 1 (of the approved 602 / 603 / 604 / 605 split): store_id NOT NULL and settings PRIMARY KEY (store_id).
-- LOCAL ONLY until the Cloud rollout is approved.
--
--   1. store_id becomes NOT NULL on categories, products, product_variants, orders, order_items, stock_movements and
--      settings. This closes the M6B-2 gap: the composite foreign keys are MATCH SIMPLE and skipped a NULL store_id.
--   2. settings: UNIQUE (store_id) NULLS NOT DISTINCT (settings_store_id_key) is replaced by PRIMARY KEY (store_id)
--      (settings_pkey). One settings row per Store, and a NULL key is impossible.
--
-- Deliberately NOT done here:
--   * legacy_fill_store stays on all seven tables. The existing RPCs and direct inserts still rely on it to supply
--     store_id (a BEFORE INSERT trigger runs before the NOT NULL check). It goes in 605, after the RPCs (604) and the
--     frontend pass the Store explicitly. Dropping it earlier breaks create_product, checkout, and so on.
--   * settings.id and settings_id_check stay. src/features/settings/api/qr.ts still does `.eq("id", true)`; 605 drops
--     them once the frontend filters on store_id.
--   * No policy, RPC, grant, Storage, profile, membership or data change.
--
-- Atomicity: ONE DO block = one statement, all-or-nothing even if the runner opens no transaction. Preconditions run
-- first and name the table and up to five row ctids. The post-conditions compare a before/after fingerprint of all data,
-- policies, function grants and Storage, and check the exact end state. The ALTERs take short ACCESS EXCLUSIVE locks.
set local lock_timeout = '10s';

do $m6c1a$
declare
  v_tables constant text[] := array[
    'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'];
  v_data constant text[] := array[
    'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings',
    'stores', 'store_members', 'profiles'];
  v_t text;
  v_ids text;
  v_pre jsonb := '{}';
  v_post jsonb := '{}';

begin
  -- ---------- preconditions ----------
  if not exists (select 1 from pg_constraint where conname = 'settings_store_id_key' and conrelid = 'public.settings'::regclass) then
    raise exception 'PRECHECK: settings_store_id_key is missing (M6B-2 not applied?)';
  end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p') then
    raise exception 'PRECHECK: settings already has a primary key';
  end if;
  foreach v_t in array v_tables loop
    execute format('select string_agg(x.k, '', '') from (select ctid::text as k from public.%I where store_id is null limit 5) x', v_t) into v_ids;
    if v_ids is not null then
      raise exception 'PRECHECK: % has rows with NULL store_id (up to five row ctids: %)', v_t, v_ids;
    end if;
  end loop;

  -- ---------- fingerprint before ----------
  foreach v_t in array v_data loop
    execute format('select md5(coalesce(string_agg(to_jsonb(t)::text, ''~'' order by to_jsonb(t)::text), '''')) from public.%I t', v_t)
      into v_ids;
    v_pre := v_pre || jsonb_build_object(v_t, v_ids);
  end loop;
  v_pre := v_pre || jsonb_build_object(
    'policies', (select md5(coalesce(string_agg(schemaname || tablename || policyname || cmd || roles::text || coalesce(qual, '') || coalesce(with_check, ''), '|'
                                       order by schemaname, tablename, policyname), '')) from pg_policies where schemaname in ('public', 'storage')),
    'functions', (select md5(coalesce(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, ''), '|'
                                        order by p.oid::regprocedure::text), '')) from pg_proc p where p.pronamespace = 'public'::regnamespace),
    'storage', (select md5(coalesce(string_agg(bucket_id || '/' || name, '|' order by bucket_id, name), '')) from storage.objects));

  -- ---------- the change ----------
  foreach v_t in array v_tables loop
    execute format('alter table public.%I alter column store_id set not null', v_t);
  end loop;
  alter table public.settings drop constraint settings_store_id_key;
  alter table public.settings add constraint settings_pkey primary key (store_id);

  -- ---------- post-conditions ----------
  foreach v_t in array v_data loop
    execute format('select md5(coalesce(string_agg(to_jsonb(t)::text, ''~'' order by to_jsonb(t)::text), '''')) from public.%I t', v_t)
      into v_ids;
    v_post := v_post || jsonb_build_object(v_t, v_ids);
  end loop;
  v_post := v_post || jsonb_build_object(
    'policies', (select md5(coalesce(string_agg(schemaname || tablename || policyname || cmd || roles::text || coalesce(qual, '') || coalesce(with_check, ''), '|'
                                       order by schemaname, tablename, policyname), '')) from pg_policies where schemaname in ('public', 'storage')),
    'functions', (select md5(coalesce(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, ''), '|'
                                        order by p.oid::regprocedure::text), '')) from pg_proc p where p.pronamespace = 'public'::regnamespace),
    'storage', (select md5(coalesce(string_agg(bucket_id || '/' || name, '|' order by bucket_id, name), '')) from storage.objects));
  if v_pre <> v_post then
    raise exception 'POSTCHECK: data, policies, function grants or Storage changed';
  end if;
  if (select count(*) from pg_attribute a where a.attname = 'store_id' and a.attnotnull and not a.attisdropped
        and a.attrelid = any (array(select format('public.%I', x)::regclass from unnest(v_tables) x))) <> 7 then
    raise exception 'POSTCHECK: store_id is not NOT NULL on all seven tables';
  end if;
  if (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p' and conname = 'settings_pkey')
       is distinct from 'PRIMARY KEY (store_id)' then
    raise exception 'POSTCHECK: settings_pkey is not PRIMARY KEY (store_id)';
  end if;
  if exists (select 1 from pg_constraint where conname = 'settings_store_id_key') then
    raise exception 'POSTCHECK: settings_store_id_key still exists';
  end if;
  if (select count(*) from pg_trigger where tgname = 'legacy_fill_store' and tgenabled = 'O') <> 7 then
    raise exception 'POSTCHECK: legacy_fill_store must stay enabled on all seven tables';
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id' and not attisdropped)
     or not exists (select 1 from pg_constraint where conname = 'settings_id_check') then
    raise exception 'POSTCHECK: settings.id / settings_id_check must stay';
  end if;
  if exists (select 1 from pg_constraint where connamespace = 'public'::regnamespace and not convalidated) then
    raise exception 'POSTCHECK: an unvalidated constraint exists';
  end if;
end $m6c1a$;
