-- M6B-2: independent multi-store foundation, CONSTRAINT step. LOCAL ONLY until Cloud is verified.
--
-- Adds the store-scoped integrity rules on top of the M6B-1 columns. store_id STAYS NULLABLE (NOT NULL and the
-- removal of legacy_fill_store belong to M6C-1). No data is changed, no RLS / RPC / grant / Storage change, no
-- membership change, profiles untouched.
--
--   1. UNIQUE (store_id, id) on categories, products, product_variants, orders, order_items: the targets that
--      make composite foreign keys possible.
--   2. Composite foreign keys (MATCH SIMPLE: a NULL category_id / order_item_id is still skipped, as before):
--        products(store_id, category_id)            -> categories(store_id, id)
--        product_variants(store_id, product_id)     -> products(store_id, id)
--        order_items(store_id, order_id)            -> orders(store_id, id)
--        order_items(store_id, variant_id)          -> product_variants(store_id, id)
--        stock_movements(store_id, variant_id)      -> product_variants(store_id, id)
--        stock_movements(store_id, order_item_id)   -> order_items(store_id, id)
--      The existing single-column foreign keys are KEPT (redundant but harmless; removed in the M6F contract step).
--      MATCH SIMPLE also skips the check when store_id itself is NULL; that cannot happen on insert because
--      legacy_fill_store fills it, and it is closed for good by NOT NULL in M6C-1.
--   3. Per-store uniqueness. The global categories_name_key / product_variants_sku_key (exact case) are dropped:
--      they are subsumed by the per-store normalized indexes. The two normalized indexes are re-created UNDER THEIR
--      EXISTING NAMES with store_id in front, because the app maps duplicate-key errors by name fragment
--      ("sku", "categories_name"). NULLS NOT DISTINCT keeps today's guarantee for any (impossible-today) NULL-store
--      rows. orders.order_no and orders.client_request_id stay globally unique, untouched.
--   4. settings: the singleton PRIMARY KEY (id) goes (it caps the table at one row); UNIQUE (store_id) NULLS NOT
--      DISTINCT gives one row per store. `id` stays (CHECK (id) and its existing default true are kept) because the app still filters
--      `.eq("id", true)`; M6C-1 makes store_id the primary key and drops id. Until then settings has no primary key.
--
-- Atomicity: ONE DO block = one statement, all-or-nothing even if the runner opens no transaction. Preconditions
-- (including a data-consistency scan for each new rule) run first and abort with the table, rule and up to five row ids.
-- Post-conditions compare a before/after fingerprint of all data, audit fields, grants, policies, functions,
-- triggers and Storage, and require the EXACT set of added and removed constraints / indexes.
do $m6b2$
declare
  v_store constant uuid := '2529147c-41d1-47e6-a5f9-2f9468254d81';
  v_tables constant text[] := array[
    'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'];
  v_t text;
  v_rule record;
  v_pre jsonb;
  v_post jsonb;
  v_key text;
  v_cnt bigint;
  v_ids text;
  v_oids oid[];
  v_con_pre text[];
  v_con_post text[];
  v_idx_pre text[];
  v_idx_post text[];
  v_def text;
  v_added text[];
  v_removed text[];
  v_exp_added text[];
  v_exp_removed text[];
  -- same fingerprint as M6B-1 (row hashes exclude store_id; the legacy trigger and function are excluded from the
  -- function / trigger fingerprints). Never selects secrets.
  v_snap constant text := $q$
    select jsonb_build_object(
      'counts', jsonb_build_object(
        'profiles', (select count(*) from public.profiles),
        'categories', (select count(*) from public.categories),
        'products', (select count(*) from public.products),
        'product_variants', (select count(*) from public.product_variants),
        'orders', (select count(*) from public.orders),
        'order_items', (select count(*) from public.order_items),
        'stock_movements', (select count(*) from public.stock_movements),
        'settings', (select count(*) from public.settings),
        'stores', (select count(*) from public.stores),
        'store_members', (select count(*) from public.store_members)),
      'sums', jsonb_build_object(
        'orders_total_satang', (select coalesce(sum(total_satang), 0) from public.orders),
        'order_items_line_total_satang', (select coalesce(sum(line_total_satang), 0) from public.order_items),
        'variants_stock', (select coalesce(sum(stock), 0) from public.product_variants),
        'movements_delta', (select coalesce(sum(delta), 0) from public.stock_movements),
        'max_order_no', (select coalesce(max(order_no), 0) from public.orders)),
      'order_no_seq', (select jsonb_build_object('last_value', last_value, 'is_called', is_called)
                         from public.orders_order_no_seq),
      'row_hashes', jsonb_build_object(
        'profiles', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.profiles t),
        'categories', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.categories t),
        'products', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.products t),
        'product_variants', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.product_variants t),
        'orders', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.orders t),
        'order_items', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.order_items t),
        'stock_movements', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.stock_movements t),
        'settings', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.store_id), '')) from public.settings t),
        'stores', (select md5(coalesce(string_agg(to_jsonb(t)::text, '~' order by t.id), '')) from public.stores t)),
      'policies', jsonb_build_object(
        'public', (select md5(coalesce(string_agg(tablename || '.' || policyname || '.' || cmd || '.' || roles::text || '.' || coalesce(qual, '') || '.' || coalesce(with_check, ''), '~' order by tablename, policyname), ''))
                     from pg_policies where schemaname = 'public'),
        'storage', (select md5(coalesce(string_agg(policyname || '.' || cmd || '.' || roles::text || '.' || coalesce(qual, '') || '.' || coalesce(with_check, ''), '~' order by policyname), ''))
                      from pg_policies where schemaname = 'storage')),
      'table_grants', (select md5(coalesce(string_agg(table_name || '.' || grantee || '.' || privilege_type, '~' order by table_name, grantee, privilege_type), ''))
                         from information_schema.role_table_grants where table_schema = 'public'),
      'column_grants', (select md5(coalesce(string_agg(table_name || '.' || grantee || '.' || privilege_type || '.' || column_name, '~' order by table_name, grantee, privilege_type, column_name), ''))
                          from information_schema.column_privileges
                         where table_schema = 'public' and grantee in ('anon', 'authenticated')),
      'functions', (select md5(coalesce(string_agg(p.oid::regprocedure::text || md5(p.prosrc), '~' order by p.oid::regprocedure::text), ''))
                      from pg_proc p where p.pronamespace = 'public'::regnamespace),
      'triggers', (select coalesce(string_agg(c.relname || '.' || t.tgname || '=' || t.tgenabled::text, ',' order by c.relname, t.tgname), '')
                     from pg_trigger t join pg_class c on c.oid = t.tgrelid
                    where not t.tgisinternal and c.relnamespace = 'public'::regnamespace),
      'nullability_and_defaults', (select md5(coalesce(string_agg(c.relname || '.' || a.attname || '.' || a.attnotnull::text || '.' || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), '~' order by c.relname, a.attname), ''))
                     from pg_attribute a join pg_class c on c.oid = a.attrelid
                     left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
                    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
                      and not (c.relname = 'settings' and a.attname = 'id')),
      'storage_objects', (select md5(coalesce(string_agg(id::text || bucket_id || name, '~' order by bucket_id, name), '')) from storage.objects),
      'storage_buckets', (select md5(coalesce(string_agg(id || public::text || coalesce(file_size_limit::text, ''), '~' order by id), '')) from storage.buckets))
  $q$;
  -- structural fingerprints of the seven tables (primary / unique / foreign keys, and every index name)
  v_con_sql constant text := $q$
    select coalesce(array_agg(r.relname || '.' || c.conname order by r.relname, c.conname), '{}')
      from pg_constraint c join pg_class r on r.oid = c.conrelid
     where c.conrelid = any ($1) and c.contype in ('p', 'u', 'f')
  $q$;
  v_idx_sql constant text := $q$
    select coalesce(array_agg(tablename || '.' || indexname order by tablename, indexname), '{}')
      from pg_indexes where schemaname = 'public' and tablename = any ($1)
  $q$;
begin
  -- ---- preconditions -----------------------------------------------------------------------------------------
  if (select count(*) from public.stores) <> 1 or not exists (select 1 from public.stores where id = v_store) then
    raise exception 'M6B2_ABORT: expected exactly the Comic Square store (M6B-1 must be applied, no second store)';
  end if;
  select array_agg(('public.' || t)::regclass::oid) into v_oids from unnest(v_tables) t;
  foreach v_t in array v_tables loop
    if not exists (select 1 from pg_attribute where attrelid = ('public.' || v_t)::regclass and attname = 'store_id'
                      and not attnotnull and not attisdropped) then
      raise exception 'M6B2_ABORT: %.store_id must exist and still be nullable', v_t;
    end if;
    if not exists (select 1 from pg_trigger where tgrelid = ('public.' || v_t)::regclass
                      and tgname = 'legacy_fill_store' and tgenabled = 'O') then
      raise exception 'M6B2_ABORT: legacy_fill_store missing or disabled on %', v_t;
    end if;
    execute format('select count(*) from public.%I where store_id is null', v_t) into v_cnt;
    if v_cnt <> 0 then
      raise exception 'M6B2_ABORT: % row(s) in % have no store_id', v_cnt, v_t;
    end if;
  end loop;
  if exists (select 1 from pg_constraint where conname in (
        'categories_store_id_id_key', 'products_store_id_id_key', 'product_variants_store_id_id_key',
        'orders_store_id_id_key', 'order_items_store_id_id_key', 'settings_store_id_key',
        'products_store_category_fkey', 'product_variants_store_product_fkey', 'order_items_store_order_fkey',
        'order_items_store_variant_fkey', 'stock_movements_store_variant_fkey', 'stock_movements_store_order_item_fkey')) then
    raise exception 'M6B2_ABORT: a M6B-2 constraint already exists';
  end if;

  -- Data must already satisfy every new rule. Nothing is repaired: a violation aborts with table, rule and ids.
  for v_rule in
    select * from (values
      ('products -> categories (category in another store or missing)',
       'select count(*), string_agg(id::text, '','') from (select p.id from public.products p left join public.categories c on c.id = p.category_id where p.category_id is not null and c.store_id is distinct from p.store_id limit 5) x'),
      ('product_variants -> products',
       'select count(*), string_agg(id::text, '','') from (select v.id from public.product_variants v left join public.products p on p.id = v.product_id where p.store_id is distinct from v.store_id limit 5) x'),
      ('order_items -> orders',
       'select count(*), string_agg(id::text, '','') from (select i.id from public.order_items i left join public.orders o on o.id = i.order_id where o.store_id is distinct from i.store_id limit 5) x'),
      ('order_items -> product_variants',
       'select count(*), string_agg(id::text, '','') from (select i.id from public.order_items i left join public.product_variants v on v.id = i.variant_id where v.store_id is distinct from i.store_id limit 5) x'),
      ('stock_movements -> product_variants',
       'select count(*), string_agg(id::text, '','') from (select m.id from public.stock_movements m left join public.product_variants v on v.id = m.variant_id where v.store_id is distinct from m.store_id limit 5) x'),
      ('stock_movements -> order_items',
       'select count(*), string_agg(id::text, '','') from (select m.id from public.stock_movements m left join public.order_items i on i.id = m.order_item_id where m.order_item_id is not null and i.store_id is distinct from m.store_id limit 5) x'),
      ('duplicate category name within a store',
       'select count(*), string_agg(ids, '','') from (select min(id::text) ids from public.categories group by store_id, lower(btrim(name)) having count(*) > 1 limit 5) x'),
      ('duplicate SKU within a store',
       'select count(*), string_agg(ids, '','') from (select min(id::text) ids from public.product_variants group by store_id, upper(btrim(sku)) having count(*) > 1 limit 5) x'),
      ('more than one settings row for a store',
       'select count(*), string_agg(ids, '','') from (select min(store_id::text) ids from public.settings group by store_id having count(*) > 1 limit 5) x')
    ) as r(label, q)
  loop
    execute v_rule.q into v_cnt, v_ids;
    if v_cnt <> 0 then
      raise exception 'M6B2_ABORT: existing data violates a new rule [%]: % row(s), ids %', v_rule.label, v_cnt, v_ids;
    end if;
  end loop;

  execute v_snap into v_pre;
  execute v_con_sql into v_con_pre using v_oids;
  execute v_idx_sql into v_idx_pre using array(select unnest(v_tables));

  -- ---- 1. composite foreign-key targets -------------------------------------------------------------------------
  alter table public.categories       add constraint categories_store_id_id_key       unique (store_id, id);
  alter table public.products         add constraint products_store_id_id_key         unique (store_id, id);
  alter table public.product_variants add constraint product_variants_store_id_id_key unique (store_id, id);
  alter table public.orders           add constraint orders_store_id_id_key           unique (store_id, id);
  alter table public.order_items      add constraint order_items_store_id_id_key      unique (store_id, id);

  -- ---- 2. composite foreign keys (MATCH SIMPLE, ON DELETE RESTRICT like the single-column keys) ------------------
  alter table public.products add constraint products_store_category_fkey
    foreign key (store_id, category_id) references public.categories (store_id, id) on delete restrict;
  alter table public.product_variants add constraint product_variants_store_product_fkey
    foreign key (store_id, product_id) references public.products (store_id, id) on delete restrict;
  alter table public.order_items add constraint order_items_store_order_fkey
    foreign key (store_id, order_id) references public.orders (store_id, id) on delete restrict;
  alter table public.order_items add constraint order_items_store_variant_fkey
    foreign key (store_id, variant_id) references public.product_variants (store_id, id) on delete restrict;
  alter table public.stock_movements add constraint stock_movements_store_variant_fkey
    foreign key (store_id, variant_id) references public.product_variants (store_id, id) on delete restrict;
  alter table public.stock_movements add constraint stock_movements_store_order_item_fkey
    foreign key (store_id, order_item_id) references public.order_items (store_id, id) on delete restrict;

  -- ---- 3. per-store uniqueness (same index names, store_id first; global exact-case keys dropped) -----------------
  alter table public.categories drop constraint categories_name_key;
  drop index public.categories_name_ci_key;
  create unique index categories_name_ci_key on public.categories (store_id, lower(btrim(name))) nulls not distinct;

  alter table public.product_variants drop constraint product_variants_sku_key;
  drop index public.product_variants_sku_ci_key;
  create unique index product_variants_sku_ci_key on public.product_variants (store_id, upper(btrim(sku))) nulls not distinct;

  -- ---- 4. settings: one row per store (id, its CHECK and its default true are untouched) ------------------------------------------------------------------------------
  alter table public.settings drop constraint settings_pkey;
  alter table public.settings add constraint settings_store_id_key unique nulls not distinct (store_id);

  -- ---- assertions: any failure raises and rolls the whole migration back -------------------------------------------
  execute v_snap into v_post;
  for v_key in select jsonb_object_keys(v_pre) loop
    if v_pre -> v_key is distinct from v_post -> v_key then
      raise exception 'M6B2_ASSERT: "%" changed during the migration', v_key;
    end if;
  end loop;

  execute v_con_sql into v_con_post using v_oids;
  execute v_idx_sql into v_idx_post using array(select unnest(v_tables));
  -- exact set of added and removed primary / unique / foreign keys (order-independent set equality)
  v_added := array(select x from unnest(v_con_post) x where x <> all (v_con_pre));
  v_removed := array(select x from unnest(v_con_pre) x where x <> all (v_con_post));
  v_exp_added := array[
    'categories.categories_store_id_id_key', 'order_items.order_items_store_order_fkey', 'order_items.order_items_store_id_id_key',
    'order_items.order_items_store_variant_fkey', 'orders.orders_store_id_id_key', 'product_variants.product_variants_store_id_id_key',
    'product_variants.product_variants_store_product_fkey', 'products.products_store_category_fkey', 'products.products_store_id_id_key',
    'settings.settings_store_id_key', 'stock_movements.stock_movements_store_order_item_fkey', 'stock_movements.stock_movements_store_variant_fkey'];
  v_exp_removed := array['categories.categories_name_key', 'product_variants.product_variants_sku_key', 'settings.settings_pkey'];
  if not (v_added <@ v_exp_added and v_added @> v_exp_added and v_removed <@ v_exp_removed and v_removed @> v_exp_removed) then
    raise exception 'M6B2_ASSERT: the set of added / removed constraints is not exactly the intended one';
  end if;
  -- exact set of added and removed index names (the two normalized indexes keep their names)
  v_added := array(select x from unnest(v_idx_post) x where x <> all (v_idx_pre));
  v_removed := array(select x from unnest(v_idx_pre) x where x <> all (v_idx_post));
  v_exp_added := array[
    'categories.categories_store_id_id_key', 'order_items.order_items_store_id_id_key', 'orders.orders_store_id_id_key',
    'product_variants.product_variants_store_id_id_key', 'products.products_store_id_id_key', 'settings.settings_store_id_key'];
  if not (v_added <@ v_exp_added and v_added @> v_exp_added and v_removed <@ v_exp_removed and v_removed @> v_exp_removed) then
    raise exception 'M6B2_ASSERT: the set of added / removed indexes is not exactly the intended one';
  end if;
  -- the six new foreign keys are validated, MATCH SIMPLE, ON DELETE RESTRICT
  if (select count(*) from pg_constraint
       where contype = 'f' and convalidated and confmatchtype = 's' and confdeltype = 'r'
         and conname in ('products_store_category_fkey', 'product_variants_store_product_fkey', 'order_items_store_order_fkey',
                         'order_items_store_variant_fkey', 'stock_movements_store_variant_fkey', 'stock_movements_store_order_item_fkey')) <> 6 then
    raise exception 'M6B2_ASSERT: the six composite foreign keys are not all validated MATCH SIMPLE / RESTRICT';
  end if;
  -- the re-created normalized indexes: unique, valid, store_id first, same expression, NULLS NOT DISTINCT
  for v_rule in select 'public.categories_name_ci_key' idx, 'lower(btrim(name))' ex
                union all select 'public.product_variants_sku_ci_key', 'upper(btrim(sku))' loop
    select pg_get_indexdef(i.indexrelid) into v_def from pg_index i
     where i.indexrelid = v_rule.idx::regclass and i.indisunique and i.indisvalid;
    if v_def is null or v_def not like '%(store_id, ' || v_rule.ex || ')%' or v_def not like '%NULLS NOT DISTINCT%' then
      raise exception 'M6B2_ASSERT: % is not the expected per-store unique index', v_rule.idx;
    end if;
  end loop;
  -- settings: one row per store, legacy id kept (CHECK (id) intact, default true), still no NULL store, no new row
  if not exists (select 1 from pg_constraint where conname = 'settings_id_check' and contype = 'c')
     or (select pg_get_expr(adbin, adrelid) from pg_attrdef where adrelid = 'public.settings'::regclass
           and adnum = (select attnum from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id')) is distinct from 'true'
     or (select count(*) from public.settings where store_id = v_store) <> 1
     or (select count(*) from public.settings) <> (v_pre -> 'counts' ->> 'settings')::bigint then
    raise exception 'M6B2_ASSERT: settings identity is not as intended';
  end if;
  -- still nullable, no default, legacy trigger installed and enabled on all seven tables (the rest is in the fingerprint)
  foreach v_t in array v_tables loop
    if exists (select 1 from pg_attribute where attrelid = ('public.' || v_t)::regclass and attname = 'store_id' and attnotnull) then
      raise exception 'M6B2_ASSERT: %.store_id must stay nullable in M6B-2', v_t;
    end if;
    if (select count(*) from pg_trigger where tgrelid = ('public.' || v_t)::regclass
          and tgname = 'legacy_fill_store' and tgenabled = 'O') <> 1 then
      raise exception 'M6B2_ASSERT: legacy_fill_store missing or disabled on %', v_t;
    end if;
  end loop;
  if (select count(*) from public.store_members) <> 0 then
    raise exception 'M6B2_ASSERT: store_members must remain empty';
  end if;
end
$m6b2$;
