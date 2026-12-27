-- M6B-1: independent multi-store foundation, EXPAND step. LOCAL ONLY until Cloud is verified.
--
-- Adds `stores` and `store_members`, adds a NULLABLE `store_id` to the seven business tables, assigns every
-- existing row to the legacy store "Comic Square", and installs the temporary `legacy_fill_store` trigger so the
-- existing single-store app keeps working. Authorization (RLS, RPCs, grants), NOT NULL, composite keys and
-- per-store uniqueness are NOT touched here: they belong to M6B-2 / M6C. `profiles.role` is untouched.
--
-- Atomicity: the whole migration is ONE statement (a single DO block), so it is all-or-nothing even if the
-- migration runner does not open its own transaction. Any failed assertion raises and rolls everything back.
--
-- Backfill: each column is added with the store id as a constant default and the default is dropped right after.
-- Postgres (11+) records the value in the catalog, so existing rows read the store id WITHOUT being rewritten and
-- WITHOUT firing any row trigger. That is deliberate: `set_audit` / `touch_settings` would overwrite
-- updated_by / updated_at on UPDATE, and the audit triggers never have to be disabled.
--
-- Approved legacy store id: 2529147c-41d1-47e6-a5f9-2f9468254d81 (M6A decision, user-approved).
do $m6b1$
declare
  v_store constant uuid := '2529147c-41d1-47e6-a5f9-2f9468254d81';
  v_tables constant text[] := array[
    'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'];
  v_t text;
  v_pre jsonb;
  v_post jsonb;
  v_key text;
  v_n int;
  -- Everything that must be identical before and after. Row hashes exclude store_id (the only intended
  -- change) and cover audit columns, snapshots and settings values. The new function and trigger are excluded
  -- from the function / trigger fingerprints. Never selects secrets.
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
        'settings', (select count(*) from public.settings)),
      'sums', jsonb_build_object(
        'orders_total_satang', (select coalesce(sum(total_satang), 0) from public.orders),
        'order_items_line_total_satang', (select coalesce(sum(line_total_satang), 0) from public.order_items),
        'variants_stock', (select coalesce(sum(stock), 0) from public.product_variants),
        'movements_delta', (select coalesce(sum(delta), 0) from public.stock_movements),
        'max_order_no', (select coalesce(max(order_no), 0) from public.orders)),
      'order_no_seq', (select jsonb_build_object('last_value', last_value, 'is_called', is_called)
                         from public.orders_order_no_seq),
      'row_hashes', jsonb_build_object(
        'profiles', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.profiles t),
        'categories', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.categories t),
        'products', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.products t),
        'product_variants', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.product_variants t),
        'orders', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.orders t),
        'order_items', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.order_items t),
        'stock_movements', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.stock_movements t),
        'settings', (select md5(coalesce(string_agg((to_jsonb(t) - 'store_id')::text, '~' order by t.id), '')) from public.settings t)),
      'policies', jsonb_build_object(
        'public', (select md5(coalesce(string_agg(tablename || '.' || policyname || '.' || cmd || '.' || roles::text || '.' || coalesce(qual, '') || '.' || coalesce(with_check, ''), '~' order by tablename, policyname), ''))
                     from pg_policies
                    where schemaname = 'public'
                      and tablename in ('profiles', 'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings')),
        'storage', (select md5(coalesce(string_agg(policyname || '.' || cmd || '.' || roles::text || '.' || coalesce(qual, '') || '.' || coalesce(with_check, ''), '~' order by policyname), ''))
                      from pg_policies where schemaname = 'storage')),
      'table_grants', (select md5(coalesce(string_agg(table_name || '.' || grantee || '.' || privilege_type, '~' order by table_name, grantee, privilege_type), ''))
                         from information_schema.role_table_grants
                        where table_schema = 'public'
                          and table_name in ('profiles', 'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings')),
      'column_grants', (select md5(coalesce(string_agg(table_name || '.' || grantee || '.' || privilege_type || '.' || column_name, '~' order by table_name, grantee, privilege_type, column_name), ''))
                          from information_schema.column_privileges
                         where table_schema = 'public' and grantee in ('anon', 'authenticated') and column_name <> 'store_id'
                           and table_name in ('profiles', 'categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings')),
      'functions', (select md5(coalesce(string_agg(p.oid::regprocedure::text || md5(p.prosrc), '~' order by p.oid::regprocedure::text), ''))
                      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> 'legacy_fill_store'),
      'triggers', (select coalesce(string_agg(c.relname || '.' || t.tgname || '=' || t.tgenabled::text, ',' order by c.relname, t.tgname), '')
                     from pg_trigger t join pg_class c on c.oid = t.tgrelid
                    where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and t.tgname <> 'legacy_fill_store'),
      'storage_objects', (select md5(coalesce(string_agg(id::text || bucket_id || name, '~' order by bucket_id, name), '')) from storage.objects),
      'storage_buckets', (select md5(coalesce(string_agg(id || public::text || coalesce(file_size_limit::text, ''), '~' order by id), '')) from storage.buckets))
  $q$;
begin
  -- Refuse to run twice or on top of a different store layout.
  if to_regclass('public.stores') is not null or to_regclass('public.store_members') is not null then
    raise exception 'M6B1_ABORT: stores / store_members already exist';
  end if;

  execute v_snap into v_pre;

  -- ---- new tables -------------------------------------------------------------------------------------
  create table public.stores (
    id         uuid primary key default gen_random_uuid(),
    name       text not null check (btrim(name) <> ''),
    is_active  boolean not null default true,
    created_at timestamptz not null default now(),
    created_by uuid references public.profiles (id) on delete restrict
  );
  comment on table public.stores is
    'Independent stores (tenants). is_active=false archives a store; history is never deleted.';

  create table public.store_members (
    store_id   uuid not null references public.stores (id) on delete restrict,
    user_id    uuid not null references public.profiles (id) on delete restrict,
    role       text not null check (role in ('owner', 'seller')),
    is_active  boolean not null default true,
    created_at timestamptz not null default now(),
    created_by uuid references public.profiles (id) on delete restrict,
    updated_at timestamptz not null default now(),
    primary key (store_id, user_id)
  );
  create index store_members_user_active_idx on public.store_members (user_id) where is_active;
  comment on table public.store_members is
    'Store membership and the store-scoped role. An inactive row keeps a historical actor visible without giving access.';

  -- Locked down: RLS on, no policy, no client privilege. Writes arrive with M6C RPCs. Supabase default
  -- privileges grant new public tables to anon/authenticated, so revoke explicitly.
  alter table public.stores enable row level security;
  alter table public.store_members enable row level security;
  revoke all on public.stores from public, anon, authenticated;
  revoke all on public.store_members from public, anon, authenticated;

  insert into public.stores (id, name) values (v_store, 'Comic Square');

  -- ---- nullable store_id, backfilled by catalog default (no row rewrite, no triggers) -------------------
  foreach v_t in array v_tables loop
    execute format(
      'alter table public.%I add column store_id uuid default %L references public.stores (id) on delete restrict',
      v_t, v_store);
    execute format('alter table public.%I alter column store_id drop default', v_t);
  end loop;

  -- ---- temporary legacy_fill_store trigger (removed in M6C-1) -----------------------------------------
  -- Fills store_id ONLY when it is NULL and exactly one store exists; otherwise fails closed. A non-NULL value
  -- is never overwritten. SECURITY DEFINER because clients cannot read stores; clients cannot supply store_id
  -- anyway (no column grant). Empty search_path: every name is schema-qualified.
  create function public.legacy_fill_store() returns trigger
    language plpgsql security definer set search_path = ''
  as $fn$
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
  $fn$;
  revoke all on function public.legacy_fill_store() from public, anon, authenticated;

  foreach v_t in array v_tables loop
    execute format(
      'create trigger legacy_fill_store before insert on public.%I for each row execute function public.legacy_fill_store()',
      v_t);
  end loop;

  -- ---- assertions: any failure raises and rolls the whole migration back ------------------------------
  execute v_snap into v_post;
  for v_key in select jsonb_object_keys(v_pre) loop
    if v_pre -> v_key is distinct from v_post -> v_key then
      raise exception 'M6B1_ASSERT: "%" changed during the migration', v_key;
    end if;
  end loop;

  if not exists (select 1 from public.stores where id = v_store and name = 'Comic Square' and is_active)
     or (select count(*) from public.stores) <> 1 then
    raise exception 'M6B1_ASSERT: Comic Square missing or an unexpected store exists';
  end if;

  foreach v_t in array v_tables loop
    execute format('select count(*) from public.%I where store_id is distinct from %L', v_t, v_store) into v_n;
    if v_n <> 0 then
      raise exception 'M6B1_ASSERT: % row(s) in % not assigned to Comic Square', v_n, v_t;
    end if;
    if (select count(*) from pg_trigger t
         where t.tgrelid = ('public.' || v_t)::regclass and t.tgname = 'legacy_fill_store' and t.tgenabled = 'O') <> 1 then
      raise exception 'M6B1_ASSERT: legacy_fill_store missing or disabled on %', v_t;
    end if;
  end loop;

  -- the existing audit triggers must be exactly as before and enabled ('O')
  if v_post ->> 'triggers' is distinct from
     'categories.audit=O,product_variants.audit=O,products.audit=O,products.category_active=O,settings.audit=O' then
    raise exception 'M6B1_ASSERT: unexpected existing trigger set / state';
  end if;

  if exists (select 1 from pg_class where oid in ('public.stores'::regclass, 'public.store_members'::regclass)
              and not relrowsecurity)
     or exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('stores', 'store_members')) then
    raise exception 'M6B1_ASSERT: new tables must have RLS on and no policy';
  end if;
  if exists (
    select 1
      from unnest(array['anon', 'authenticated']) r,
           unnest(array['public.stores', 'public.store_members']) tb,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
     where has_table_privilege(r, tb, p)) then
    raise exception 'M6B1_ASSERT: anon/authenticated must have no privilege on the new tables';
  end if;
  if has_function_privilege('anon', 'public.legacy_fill_store()', 'execute')
     or has_function_privilege('authenticated', 'public.legacy_fill_store()', 'execute') then
    raise exception 'M6B1_ASSERT: legacy_fill_store must not be callable by clients';
  end if;
end
$m6b1$;
