begin;
select plan(22);

-- M6C-1 step 1 (20260101000602): store_id NOT NULL on the seven business tables and settings PRIMARY KEY (store_id).
-- After 605 nothing fills store_id any more and settings.id is gone. Everything rolls back.

-- ---------- catalog ----------
select is((select count(*)::int from pg_attribute where attname = 'store_id' and attnotnull and not attisdropped
            and attrelid in ('public.categories'::regclass, 'public.products'::regclass, 'public.product_variants'::regclass,
                             'public.orders'::regclass, 'public.order_items'::regclass, 'public.stock_movements'::regclass,
                             'public.settings'::regclass)), 7, 'store_id is NOT NULL on all seven tables');
select is((select count(*)::int from pg_trigger where tgname = 'legacy_fill_store'), 0,
  'legacy_fill_store is gone from all seven tables (605)');
select is((select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p'),
  'PRIMARY KEY (store_id)', 'settings has PRIMARY KEY (store_id)');
select is((select conname::text from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p'), 'settings_pkey', 'the primary key is named settings_pkey');
select is((select count(*)::int from pg_constraint where conname = 'settings_store_id_key'), 0, 'the interim settings_store_id_key is gone');
select is((select count(*)::int from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id' and not attisdropped), 0,
  'settings.id is gone (605)');
select is((select count(*)::int from pg_constraint where conname = 'settings_id_check'), 0, 'settings_id_check is gone (605)');
select is((select count(*)::int from pg_constraint where connamespace = 'public'::regnamespace and not convalidated), 0, 'every constraint is validated');
select is((select count(*)::int from public.settings where store_id is null), 0, 'no settings row without a store');

-- ---------- NOT NULL is enforced (as the table owner, so only the constraint can say no) ----------
select throws_ok($$insert into public.categories (name, store_id) values ('NN', null)$$, '23502', null, 'categories: NULL store_id is rejected');
select throws_ok($$insert into public.products (name, store_id) values ('NN', null)$$, '23502', null, 'products: NULL store_id is rejected');
select throws_ok($$insert into public.settings (store_id) values (null)$$, '23502', null, 'settings: NULL store_id is rejected');
insert into public.categories (name, store_id) values ('M6C1 clear', '2529147c-41d1-47e6-a5f9-2f9468254d81'); -- own row: the test never depends on existing data
select throws_ok($$update public.categories set store_id = null$$, 'P0001', 'STORE_IMMUTABLE', 'an existing row cannot have its store_id cleared (immutable, and NOT NULL behind it)');

-- ---------- nothing fills it in (605) ----------
select throws_ok($$insert into public.categories (name) values ('M6C1 no fill')$$, '23502', null, 'an insert without store_id fails (no legacy_fill_store)');

-- ---------- settings: exactly one row per store ----------
select throws_ok($$insert into public.settings (store_id) values ('2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505',
  'duplicate key value violates unique constraint "settings_pkey"', 'Comic Square cannot get a second settings row');
select lives_ok($$insert into public.settings (store_id) values ('2529147c-41d1-47e6-a5f9-2f9468254d81') on conflict (store_id) do nothing$$,
  'ON CONFLICT (store_id) works against the primary key');
select is((select count(*)::int from public.settings where store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81'), 1, 'Comic Square still has exactly one settings row');

-- a second store (test only): its own settings row, and a NULL store_id still fails closed with two stores
insert into public.stores (id, name) values ('99999999-9999-4999-8999-999999999991', 'M6C1 second store');
select lives_ok($$insert into public.settings (store_id) values ('99999999-9999-4999-8999-999999999991')$$, 'a second store gets its own settings row');
select throws_ok($$insert into public.categories (name) values ('Ambiguous')$$, '23502', null,
  'with two stores an insert without store_id still fails');
select throws_ok($$insert into public.settings (store_id) values ('99999999-9999-4999-8999-999999999991')$$, '23505',
  'duplicate key value violates unique constraint "settings_pkey"', 'the second store cannot get two rows either');

-- ---------- nothing else moved ----------
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('stores', 'store_members')), 0,
  'still no policy on stores / store_members (they are read through definer RPCs only)');
select is((select count(*)::int from pg_class where relname in ('categories','products','product_variants','orders','order_items','stock_movements','settings')
            and relnamespace = 'public'::regnamespace and not relrowsecurity), 0, 'RLS is still enabled on every business table');

select * from finish();
rollback;
