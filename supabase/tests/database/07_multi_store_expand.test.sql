begin;
select plan(40);

-- M6B-1 (expand): stores / store_members exist and are closed to clients, every business row belongs to Comic Square,
-- and the temporary legacy_fill_store trigger fills (never overwrites) store_id and fails closed. Authorization is
-- still the global role model; that changes in M6C. Everything here rolls back.

-- ---------- the new tables ----------
select has_table('public', 'stores', 'stores exists');
select has_table('public', 'store_members', 'store_members exists');
select is((select relrowsecurity from pg_class where oid = 'public.stores'::regclass), true, 'stores: RLS on');
select is((select relrowsecurity from pg_class where oid = 'public.store_members'::regclass), true, 'store_members: RLS on');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('stores', 'store_members')), 0,
  'no policy on either new table yet (M6C)');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name in ('stores', 'store_members') and grantee in ('anon', 'authenticated', 'PUBLIC')), 0,
  'anon / authenticated / PUBLIC hold no table privilege on the new tables');

select is((select name from public.stores where id = '2529147c-41d1-47e6-a5f9-2f9468254d81'), 'Comic Square', 'Comic Square exists with the approved UUID');
select is((select is_active from public.stores where id = '2529147c-41d1-47e6-a5f9-2f9468254d81'), true, 'Comic Square is active');
select is((select count(*)::int from public.stores), 1, 'exactly one store exists');
select is((select count(*)::int from public.stores where btrim(name) = ''), 0, 'no blank store name');
select throws_ok($$insert into public.stores (name) values ('  ')$$, '23514', null, 'a blank store name is rejected');
select throws_ok($$insert into public.store_members (store_id, user_id, role) values ('2529147c-41d1-47e6-a5f9-2f9468254d81', '00000000-0000-0000-0000-000000000000', 'owner')$$,
  '23503', null, 'a member must be an existing profile');

-- ---------- existing rows ----------
select is((select count(*)::int from (
    select store_id from public.categories union all select store_id from public.products union all
    select store_id from public.product_variants union all select store_id from public.orders union all
    select store_id from public.order_items union all select store_id from public.stock_movements union all
    select store_id from public.settings) x
  where store_id is distinct from '2529147c-41d1-47e6-a5f9-2f9468254d81'), 0,
  'every existing business row in the seven tables belongs to Comic Square');

-- ---------- clients cannot choose a store ----------
insert into auth.users (id, email) values
  ('77777777-7777-7777-7777-777777777771', 'm6b1-a@t.test');
select set_config('request.jwt.claims', '{"sub":"77777777-7777-7777-7777-777777777771","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select count(*) from public.stores$$, '42501', null, 'authenticated cannot read stores');
select throws_ok($$select count(*) from public.store_members$$, '42501', null, 'authenticated cannot read store_members');
select throws_ok($$insert into public.stores (name) values ('Evil')$$, '42501', null, 'authenticated cannot create a store');
select throws_ok($$insert into public.store_members (store_id, user_id, role) values ('2529147c-41d1-47e6-a5f9-2f9468254d81', '77777777-7777-7777-7777-777777777771', 'owner')$$,
  '42501', null, 'authenticated cannot make itself a member / owner');
select throws_ok($$insert into public.categories (name, store_id) values ('Sneaky', '2529147c-41d1-47e6-a5f9-2f9468254d81')$$,
  '42501', null, 'a client cannot supply store_id on a direct insert (no column grant)');
select throws_ok($$select public.legacy_fill_store()$$, '42501', null, 'the trigger function is not callable by clients');

-- ---------- insert paths fill the legacy store (as a signed-in seller) ----------
-- direct client inserts (existing column grants)
insert into public.categories (name) values ('M6B1 Cat');
select is((select store_id::text from public.categories where name = 'M6B1 Cat'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'categories (direct insert) gets Comic Square');

-- create_product: products, product_variants and the initial stock_movements row
select lives_ok($$select public.create_product('{"name":"M6B1 Product"}', '[{"name":"V","sku":"M6B1-V1","price_satang":10000,"stock":5}]')$$,
  'create_product still works');
select is((select store_id::text from public.products where name = 'M6B1 Product'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'products (create_product) gets Comic Square');
select is((select store_id::text from public.product_variants where sku = 'M6B1-V1'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'product_variants (create_product) gets Comic Square');
select is((select m.store_id::text from public.stock_movements m join public.product_variants v on v.id = m.variant_id
            where v.sku = 'M6B1-V1' and m.type = 'initial'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'stock_movements (initial, create_product) gets Comic Square');

-- direct variant insert (existing column grants)
insert into public.product_variants (product_id, name, sku, price_satang)
  select id, 'Direct', 'M6B1-V2', 500 from public.products where name = 'M6B1 Product';
select is((select store_id::text from public.product_variants where sku = 'M6B1-V2'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'product_variants (direct insert) gets Comic Square');

-- checkout: orders, order_items, stock_movements (sale)
select lives_ok($$select public.checkout('a6b10000-0000-0000-0000-000000000001',
  (select jsonb_build_array(jsonb_build_object('variant_id', id, 'quantity', 2)) from public.product_variants where sku = 'M6B1-V1'),
  'cash', 30000, 20000)$$, 'checkout still works');
select is((select o.store_id::text from public.orders o where o.client_request_id = 'a6b10000-0000-0000-0000-000000000001'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'orders (checkout) gets Comic Square');
select is((select i.store_id::text from public.order_items i join public.orders o on o.id = i.order_id
            where o.client_request_id = 'a6b10000-0000-0000-0000-000000000001'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'order_items (checkout) gets Comic Square');
select is((select m.store_id::text from public.stock_movements m join public.order_items i on i.id = m.order_item_id
            join public.orders o on o.id = i.order_id
            where o.client_request_id = 'a6b10000-0000-0000-0000-000000000001' and m.type = 'sale'),
  '2529147c-41d1-47e6-a5f9-2f9468254d81', 'stock_movements (sale, checkout) gets Comic Square');

-- the trigger does not bypass existing business constraints
select throws_ok($$insert into public.categories (name) values ('M6B1 Cat')$$, '23505', null, 'duplicate category name is still rejected');
select throws_ok($$select public.create_product('{"name":"Dup"}', '[{"name":"A","sku":"m6b1-v1","price_satang":1}]')$$,
  null, 'DUPLICATE_SKU', 'duplicate SKU (case-insensitive) is still rejected');

-- ---------- settings insert path, as the table owner ----------
reset role;
delete from public.settings;
insert into public.settings (id) values (true);
select is((select store_id::text from public.settings), '2529147c-41d1-47e6-a5f9-2f9468254d81', 'settings insert gets Comic Square');

-- ---------- a non-NULL store_id is never overwritten; with two stores a NULL fails closed ----------
insert into public.stores (id, name) values ('99999999-9999-4999-8999-999999999999', 'Second (test only)');
insert into public.categories (id, name, store_id) values ('cc000000-0000-0000-0000-0000000000b1', 'Explicit', '99999999-9999-4999-8999-999999999999');
select is((select store_id::text from public.categories where id = 'cc000000-0000-0000-0000-0000000000b1'),
  '99999999-9999-4999-8999-999999999999', 'an explicit store_id is kept, not overwritten');

select throws_ok($$insert into public.categories (name) values ('Ambiguous')$$, 'P0001', 'NO_STORE_CONTEXT', 'categories: NULL store_id fails closed with two stores');
select throws_ok($$insert into public.products (name) values ('Ambiguous')$$, 'P0001', 'NO_STORE_CONTEXT', 'products: fails closed with two stores');
select throws_ok($$insert into public.product_variants (id) values (gen_random_uuid())$$, 'P0001', 'NO_STORE_CONTEXT', 'product_variants: fails closed with two stores');
select throws_ok($$insert into public.orders (id) values (gen_random_uuid())$$, 'P0001', 'NO_STORE_CONTEXT', 'orders: fails closed with two stores');
select throws_ok($$insert into public.order_items (id) values (gen_random_uuid())$$, 'P0001', 'NO_STORE_CONTEXT', 'order_items: fails closed with two stores');
select throws_ok($$insert into public.stock_movements (id) values (gen_random_uuid())$$, 'P0001', 'NO_STORE_CONTEXT', 'stock_movements: fails closed with two stores');
select throws_ok($$insert into public.settings (id) values (false)$$, 'P0001', 'NO_STORE_CONTEXT', 'settings: fails closed with two stores');

select * from finish();
rollback;
