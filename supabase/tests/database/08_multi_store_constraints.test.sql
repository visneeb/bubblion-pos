begin;
select plan(47);
-- M6C-9: since 609 a key must be registered before checkout. t_checkout = register (idempotent) then the REAL checkout; test-only, rolled back with the file.
create function public.t_checkout(p_store uuid, p_key uuid, p_items jsonb, p_method text, p_cash bigint, p_total bigint) returns jsonb
language plpgsql as $f$ begin perform public.begin_checkout_attempt(p_store, p_key); return public.checkout(p_store, p_key, p_items, p_method, p_cash, p_total); end $f$;
grant execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) to authenticated;
revoke execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) from public, anon, service_role;

-- M6B-2 (constraints, final shape after 604/605): composite store-consistency keys, per-store uniqueness and per-store
-- settings. Authorization is the Store membership model. Everything rolls back. Part A signs in as a Seller of Comic Square
-- and exercises the Store-scoped RPCs; part B adds a second store (test only) and uses explicit store ids.

select set_config('t.settings_before', (select md5(to_jsonb(s)::text) from public.settings s
                                          where store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81'), true);
insert into auth.users (id, email) values ('88888888-8888-8888-8888-888888888881', 'm6b2-a@t.test');
insert into public.store_members (store_id, user_id, role) values ('2529147c-41d1-47e6-a5f9-2f9468254d81', '88888888-8888-8888-8888-888888888881', 'seller');

-- ================= catalog of what M6B-2 created and removed =================
select is((select count(*)::int from pg_constraint where convalidated and conname in (
    'categories_store_id_id_key', 'products_store_id_id_key', 'product_variants_store_id_id_key', 'orders_store_id_id_key',
    'order_items_store_id_id_key', 'settings_pkey', 'products_store_category_fkey', 'product_variants_store_product_fkey',
    'order_items_store_order_fkey', 'order_items_store_variant_fkey', 'stock_movements_store_variant_fkey',
    'stock_movements_store_order_item_fkey')), 12, 'all 12 new constraints exist and are validated');
select is((select count(*)::int from pg_constraint where conname in (
    'products_category_id_fkey', 'product_variants_product_id_fkey', 'order_items_order_id_fkey', 'order_items_variant_id_fkey',
    'stock_movements_variant_id_fkey', 'stock_movements_order_item_id_fkey')), 6, 'the single-column foreign keys are kept');
select is((select count(*)::int from pg_constraint where conname in ('categories_name_key', 'product_variants_sku_key', 'settings_store_id_key')), 0,
  'the global exact-case keys and the interim settings unique key are gone (M6C-1 602 made store_id the settings primary key)');
select is((select count(*)::int from pg_constraint where conname in ('orders_order_no_key', 'orders_client_request_id_key')), 2,
  'order_no and client_request_id stay globally unique');
select is((select count(*)::int from pg_attribute where attname = 'store_id' and attnotnull and not attisdropped
            and attrelid in ('public.categories'::regclass, 'public.products'::regclass, 'public.product_variants'::regclass,
                             'public.orders'::regclass, 'public.order_items'::regclass, 'public.stock_movements'::regclass,
                             'public.settings'::regclass)), 7, 'store_id is NOT NULL on all seven tables (M6C-1 602)');
select is((select count(*)::int from pg_trigger where tgname = 'legacy_fill_store'), 0, 'legacy_fill_store is gone from all seven tables (605)');
select is((select count(*)::int from public.store_members where store_id <> '2529147c-41d1-47e6-a5f9-2f9468254d81'), 0, 'store_members holds only Comic Square rows');

-- ================= part A: existing RPCs still work (one store) =================
select set_config('request.jwt.claims', '{"sub":"88888888-8888-8888-8888-888888888881","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$select public.create_product('2529147c-41d1-47e6-a5f9-2f9468254d81', '{"name":"M6B2 Product"}', '[{"name":"V","sku":"M6B2-V1","price_satang":10000,"stock":5}]')$$, 'create_product still works');
select lives_ok($$select public.adjust_stock('2529147c-41d1-47e6-a5f9-2f9468254d81', (select id from public.product_variants where sku = 'M6B2-V1'), 'add', 3, 'm6b2 test')$$, 'adjust_stock still works');
select is((select stock from public.product_variants where sku = 'M6B2-V1'), 8, 'adjust_stock added 3');
select lives_ok($$select public.t_checkout('2529147c-41d1-47e6-a5f9-2f9468254d81', 'a6b20000-0000-0000-0000-000000000001',
  (select jsonb_build_array(jsonb_build_object('variant_id', id, 'quantity', 2)) from public.product_variants where sku = 'M6B2-V1'),
  'cash', 30000, 20000)$$, 'checkout still works');
select is((select stock from public.product_variants where sku = 'M6B2-V1'), 6, 'checkout deducted 2');
select lives_ok($$select public.cancel_order('2529147c-41d1-47e6-a5f9-2f9468254d81', (select id from public.orders where client_request_id = 'a6b20000-0000-0000-0000-000000000001'), 'm6b2 test')$$,
  'cancel_order still works');
select is((select stock from public.product_variants where sku = 'M6B2-V1'), 8, 'cancel_order restored the stock');
select throws_ok($$insert into public.categories (name, store_id) values ('M6B2 Cat', '2529147c-41d1-47e6-a5f9-2f9468254d81'), ('  m6b2 cat ', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505', null,
  'same-store duplicate category (case / whitespace) fails through a seller insert too');

reset role;
select is((select count(*)::int from (
    select store_id from public.categories union all select store_id from public.products union all
    select store_id from public.product_variants union all select store_id from public.orders union all
    select store_id from public.order_items union all select store_id from public.stock_movements union all
    select store_id from public.settings) x
  where store_id is distinct from '2529147c-41d1-47e6-a5f9-2f9468254d81'), 0,
  'every row (existing and just created) is still assigned to Comic Square');

-- ================= part B: a second store, explicit store ids =================
insert into public.stores (id, name) values ('99999999-9999-4999-8999-999999999999', 'Second (test only)');

insert into public.categories (id, name, store_id) values
  ('cc000000-0000-0000-0000-0000000000a1', 'Alpha', '2529147c-41d1-47e6-a5f9-2f9468254d81'),
  ('cc000000-0000-0000-0000-0000000000a2', 'Beta',  '99999999-9999-4999-8999-999999999999');

-- ---- category name uniqueness is per store ----
select throws_ok($$insert into public.categories (name, store_id) values ('Alpha', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505', null,
  'same store: duplicate category name fails');
select throws_ok($$insert into public.categories (name, store_id) values ('  ALPHA ', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505', null,
  'same store: case / whitespace variant fails');
select lives_ok($$insert into public.categories (name, store_id) values ('Alpha', '99999999-9999-4999-8999-999999999999')$$,
  'another store: the same category name is allowed');
select throws_ok($$insert into public.categories (name, store_id) values (' alpha', '99999999-9999-4999-8999-999999999999')$$, '23505', null,
  'another store: still unique inside that store');

-- ---- products -> categories (nullable) ----
select lives_ok($$insert into public.products (id, name, category_id, store_id) values
  ('aa000000-0000-0000-0000-0000000000a1', 'P1', 'cc000000-0000-0000-0000-0000000000a1', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$,
  'same-store category reference succeeds');
select throws_ok($$insert into public.products (name, category_id, store_id) values
  ('PX', 'cc000000-0000-0000-0000-0000000000a1', '99999999-9999-4999-8999-999999999999')$$, '23503', null,
  'a category from another store is refused (composite FK)');
select lives_ok($$insert into public.products (id, name, store_id) values ('aa000000-0000-0000-0000-0000000000a2', 'P2', '99999999-9999-4999-8999-999999999999')$$,
  'a NULL category stays valid');
select throws_ok($$update public.products set store_id = '99999999-9999-4999-8999-999999999999' where id = 'aa000000-0000-0000-0000-0000000000a1'$$, 'P0001', 'STORE_IMMUTABLE',
  'moving a product to another store is refused (store_id is immutable; the composite FK is the second line)');

-- ---- variants -> products, SKU uniqueness per store ----
select lives_ok($$insert into public.product_variants (id, product_id, name, sku, price_satang, store_id) values
  ('bb000000-0000-0000-0000-0000000000a1', 'aa000000-0000-0000-0000-0000000000a1', 'V1', 'SKU-1', 100, '2529147c-41d1-47e6-a5f9-2f9468254d81')$$,
  'same-store product reference succeeds');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang, store_id) values
  ('aa000000-0000-0000-0000-0000000000a1', 'VX', 'SKU-X', 100, '99999999-9999-4999-8999-999999999999')$$, '23503', null,
  'a product from another store is refused (composite FK)');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang, store_id) values
  ('aa000000-0000-0000-0000-0000000000a1', 'D', 'SKU-1', 100, '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505', null,
  'same store: duplicate SKU fails');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang, store_id) values
  ('aa000000-0000-0000-0000-0000000000a1', 'D', '  sku-1 ', 100, '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505', null,
  'same store: normalized (case / whitespace) SKU fails');
select lives_ok($$insert into public.product_variants (id, product_id, name, sku, price_satang, store_id) values
  ('bb000000-0000-0000-0000-0000000000a2', 'aa000000-0000-0000-0000-0000000000a2', 'V2', 'sku-1', 100, '99999999-9999-4999-8999-999999999999')$$,
  'another store: the same normalized SKU is allowed');

-- ---- orders / order_items ----
insert into public.orders (id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang, cash_received_satang, change_given_satang, store_id) values
  ('00000000-0000-4000-8000-0000000000e1', '88888888-8888-8888-8888-888888888881', 'e6b20000-0000-0000-0000-000000000001', 'cash', 100, 100, 100, 0, '2529147c-41d1-47e6-a5f9-2f9468254d81'),
  ('00000000-0000-4000-8000-0000000000e2', '88888888-8888-8888-8888-888888888881', 'e6b20000-0000-0000-0000-000000000002', 'cash', 100, 100, 100, 0, '99999999-9999-4999-8999-999999999999');

select lives_ok($$insert into public.order_items (id, order_id, variant_id, product_name, variant_name, sku, unit_price_satang, quantity, line_total_satang, store_id) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1', 'bb000000-0000-0000-0000-0000000000a1', 'P1', 'V1', 'SKU-1', 100, 1, 100, '2529147c-41d1-47e6-a5f9-2f9468254d81')$$,
  'same-store order and variant references succeed');
select throws_ok($$insert into public.order_items (order_id, variant_id, product_name, variant_name, sku, unit_price_satang, quantity, line_total_satang, store_id) values
  ('00000000-0000-4000-8000-0000000000e1', 'bb000000-0000-0000-0000-0000000000a1', 'P1', 'V1', 'SKU-1', 100, 1, 100, '99999999-9999-4999-8999-999999999999')$$, '23503', null,
  'an order from another store is refused (composite FK)');
select throws_ok($$insert into public.order_items (order_id, variant_id, product_name, variant_name, sku, unit_price_satang, quantity, line_total_satang, store_id) values
  ('00000000-0000-4000-8000-0000000000e1', 'bb000000-0000-0000-0000-0000000000a2', 'P2', 'V2', 'sku-1', 100, 1, 100, '2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23503', null,
  'a variant from another store is refused (composite FK)');

-- ---- stock movements (order_item_id nullable) ----
select lives_ok($$insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, order_item_id, performed_by, store_id) values
  ('bb000000-0000-0000-0000-0000000000a1', 'sale', -1, 1, 0, '00000000-0000-4000-8000-0000000000f1', '88888888-8888-8888-8888-888888888881', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$,
  'same-store variant and order item succeed');
select lives_ok($$insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, performed_by, store_id) values
  ('bb000000-0000-0000-0000-0000000000a2', 'adjust_add', 1, 0, 1, '88888888-8888-8888-8888-888888888881', '99999999-9999-4999-8999-999999999999')$$,
  'a NULL order item stays valid');
select throws_ok($$insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, performed_by, store_id) values
  ('bb000000-0000-0000-0000-0000000000a1', 'adjust_add', 1, 0, 1, '88888888-8888-8888-8888-888888888881', '99999999-9999-4999-8999-999999999999')$$, '23503', null,
  'a variant from another store is refused (composite FK)');
select throws_ok($$insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, order_item_id, performed_by, store_id) values
  ('bb000000-0000-0000-0000-0000000000a2', 'sale', -1, 1, 0, '00000000-0000-4000-8000-0000000000f1', '88888888-8888-8888-8888-888888888881', '99999999-9999-4999-8999-999999999999')$$, '23503', null,
  'an order item from another store is refused (composite FK)');

-- ---- deleting a referenced row is still restricted ----
select throws_ok($$delete from public.categories where id = 'cc000000-0000-0000-0000-0000000000a1'$$, '23503', null, 'a category in use cannot be deleted');
select throws_ok($$delete from public.orders where id = '00000000-0000-4000-8000-0000000000e1'$$, '23503', null, 'an order with items cannot be deleted');

-- ---- order numbers and replay keys stay GLOBAL ----
select throws_ok($$insert into public.orders (id, order_no, seller_id, client_request_id, payment_method, subtotal_satang, total_satang, cash_received_satang, change_given_satang, store_id)
  overriding system value
  select gen_random_uuid(), order_no, seller_id, gen_random_uuid(), payment_method, subtotal_satang, total_satang, cash_received_satang, change_given_satang, '99999999-9999-4999-8999-999999999999'
    from public.orders where id = '00000000-0000-4000-8000-0000000000e1'$$,
  '23505', 'duplicate key value violates unique constraint "orders_order_no_key"', 'order_no stays globally unique, even across stores');
select throws_ok($$insert into public.orders (seller_id, client_request_id, payment_method, subtotal_satang, total_satang, cash_received_satang, change_given_satang, store_id)
  values ('88888888-8888-8888-8888-888888888881', 'e6b20000-0000-0000-0000-000000000001', 'cash', 100, 100, 100, 0, '99999999-9999-4999-8999-999999999999')$$,
  '23505', 'duplicate key value violates unique constraint "orders_client_request_id_key"', 'client_request_id stays globally unique, even across stores');

-- ---- settings: one row per store ----
select is((select count(*)::int from public.settings where store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81'), 1,
  'Comic Square has exactly one settings row');
select is((select md5(to_jsonb(s)::text) from public.settings s where store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81'),
  current_setting('t.settings_before'), 'the Comic Square settings row is byte-for-byte unchanged');
select lives_ok($$insert into public.settings (store_id) values ('99999999-9999-4999-8999-999999999999')$$, 'a second store can have its own settings row');
select throws_ok($$insert into public.settings (store_id) values ('99999999-9999-4999-8999-999999999999')$$, '23505',
  'duplicate key value violates unique constraint "settings_pkey"', 'a store cannot have two settings rows');
select throws_ok($$insert into public.settings (store_id) values ('2529147c-41d1-47e6-a5f9-2f9468254d81')$$, '23505',
  'duplicate key value violates unique constraint "settings_pkey"', 'Comic Square cannot get a second settings row');
select is((select count(*)::int from public.settings), 2, 'two settings rows in total (one per store), none added to Comic Square');
select is((select count(*)::int from pg_constraint where conname = 'settings_id_check'), 0, 'settings_id_check is gone (605)');

select * from finish();
rollback;
