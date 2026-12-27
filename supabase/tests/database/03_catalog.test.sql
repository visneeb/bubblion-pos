-- M3a: catalog integrity (migration 20260101000200).
begin;
select plan(72);

-- ---------- fixtures (as postgres) ----------
insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222222', 'seller@t.test'),
  ('33333333-3333-3333-3333-333333333333', 'gone@t.test');

-- Store-membership model (M6C-1 604): one fixture Store; every fixture user is a member (Owner where the file used to make the
-- profile an owner). The Store becomes the DEFAULT store_id of the seven tables for the rest of this rolled-back transaction, so the
-- existing fixtures and direct inserts name it implicitly; explicit-Store behaviour is covered by 11_store_authorization / 12_store_storage.
insert into public.stores (id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'Fixture store');
insert into public.store_members (store_id, user_id, role) values
  ('ffffffff-0000-4000-8000-0000000000f1', '22222222-2222-2222-2222-222222222222', 'seller'),
  ('ffffffff-0000-4000-8000-0000000000f1', '33333333-3333-3333-3333-333333333333', 'seller');
insert into public.settings (store_id) values ('ffffffff-0000-4000-8000-0000000000f1') on conflict do nothing;
alter table public.categories alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.products alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.product_variants alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.orders alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.order_items alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.stock_movements alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
update public.profiles set is_active = false where id = '33333333-3333-3333-3333-333333333333';

insert into public.categories (id, name, is_active) values
  ('cccccccc-0000-0000-0000-000000000001', 'Zz Pins', true),
  ('cccccccc-0000-0000-0000-000000000002', 'Zz Old', false),
  ('cccccccc-0000-0000-0000-000000000003', 'Zz Temp', true);
insert into public.products (id, category_id, name, is_active) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'P1', true),
  ('aaaaaaaa-0000-0000-0000-000000000002', null, 'P2 off', false),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000003', 'P3', true);
insert into public.product_variants (id, product_id, name, sku, price_satang, stock, is_active) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'V1', 'CS-A-1', 1000, 5, true),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'V2', 'CS-A-2', 1000, 5, true),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000002', 'V3', 'CS-B-1', 1000, 0, false),
  ('bbbbbbbb-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000003', 'V4', 'CS-C-1', 1000, 0, true);

-- fixtures themselves respect the category guard
select throws_ok($$insert into public.products (category_id, name) values ('cccccccc-0000-0000-0000-000000000002', 'X')$$,
  'CATEGORY_INACTIVE', 'even postgres cannot put a new product into an inactive category');

-- ---------- structural ----------
select is(has_function_privilege('authenticated', 'public.set_variant_active(uuid, uuid, boolean)', 'execute')
      and has_function_privilege('authenticated', 'public.set_product_active(uuid, uuid, boolean)', 'execute'), true,
  'authenticated can execute both is_active RPCs');
select is(has_function_privilege('anon', 'public.set_variant_active(uuid, uuid, boolean)', 'execute')
       or has_function_privilege('anon', 'public.set_product_active(uuid, uuid, boolean)', 'execute')
       or has_function_privilege('authenticated', 'public.check_product_category()', 'execute'), false,
  'anon cannot execute the RPCs; nobody calls the trigger function');

-- table-level AND column-level product INSERT privilege are both gone
select is(has_table_privilege('authenticated', 'public.products', 'insert'), false, 'no table-level INSERT on products');
select is((select count(*)::int from unnest(array['category_id', 'name', 'description', 'is_active']) c
            where has_column_privilege('authenticated', 'public.products', c, 'insert')),
  0, 'no column-level INSERT on any products column');
select is(has_column_privilege('authenticated', 'public.products', 'is_active', 'update'), false, 'products.is_active is not directly updatable');
select is(has_column_privilege('authenticated', 'public.product_variants', 'is_active', 'insert'), false, 'product_variants.is_active is not directly insertable');
select is(has_column_privilege('authenticated', 'public.product_variants', 'is_active', 'update'), false, 'product_variants.is_active is not directly updatable');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'products' and cmd = 'INSERT'),
  0, 'no INSERT policy on products');
select is((select count(*)::int from unnest(array['category_id', 'name', 'description']) c
            where not has_column_privilege('authenticated', 'public.products', c, 'update')), 0,
  'products name/description/category stay updatable');
select is((select count(*)::int from unnest(array['name', 'sku', 'price_satang']) c
            where not has_column_privilege('authenticated', 'public.product_variants', c, 'update')), 0,
  'variant name/sku/price stay updatable');

-- ================= seller =================
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;

-- ---------- direct product INSERT attempts ----------
select throws_ok($$insert into public.products (name) values ('Direct')$$, '42501', null, 'direct product INSERT is denied');
select throws_ok($$insert into public.products (category_id, name, description, is_active) values (null, 'Direct', 'd', true)$$,
  '42501', null, 'direct product INSERT with every column is denied');

-- ---------- case-insensitive SKU ----------
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang) values ('aaaaaaaa-0000-0000-0000-000000000001', 'D', 'cs-a-1', 1)$$,
  '23505', null, 'lower-case copy of an existing SKU is rejected');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang) values ('aaaaaaaa-0000-0000-0000-000000000001', 'D', '  Cs-A-1 ', 1)$$,
  '23505', null, 'padded mixed-case copy is rejected');
select throws_ok($$update public.product_variants set sku = 'cs-a-1' where id = 'bbbbbbbb-0000-0000-0000-000000000002'$$,
  '23505', null, 'renaming a SKU to a case-variant of another is rejected');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"cs-a-2","price_satang":1}]')$$,
  'DUPLICATE_SKU', 'create_product rejects a case-variant SKU');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"Q-1","price_satang":1},{"name":"B","sku":"q-1","price_satang":1}]')$$,
  'DUPLICATE_SKU', 'create_product rejects case-variants inside one request');
select lives_ok($$insert into public.product_variants (product_id, name, sku, price_satang)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'V5', 'CS-A-3', 1000)$$,
  'a new unique SKU can be inserted directly');
select is((select is_active from public.product_variants where id = (select id from public.product_variants where sku = 'CS-A-3')), true,
  'directly inserted variant takes the database default is_active = true');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang, is_active)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'V6', 'CS-A-6', 1, false)$$,
  '42501', null, 'direct variant INSERT cannot set is_active');

-- ---------- case-insensitive category names ----------
select throws_ok($$insert into public.categories (name) values ('ZZ PINS')$$, '23505', null, 'category name differing by case is rejected');
select throws_ok($$insert into public.categories (name) values ('  zz pins ')$$, '23505', null, 'padded category name is rejected');
select throws_ok($$update public.categories set name = 'zZ pINS' where id = 'cccccccc-0000-0000-0000-000000000003'$$,
  '23505', null, 'renaming a category to a case-variant is rejected');
select lives_ok($$update public.categories set name = 'Zz Temp 2' where id = 'cccccccc-0000-0000-0000-000000000003'$$, 'ordinary category rename works');
select lives_ok($$update public.categories set name = 'ZZ TEMP' where id = 'cccccccc-0000-0000-0000-000000000003'$$, 'a category can change its own case');

-- ---------- direct update permissions ----------
select lives_ok($$update public.products set name = 'P1 renamed', description = 'd' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'seller can edit product name and description');
select lives_ok($$update public.product_variants set name = 'V1b', price_satang = 2000 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  'seller can edit variant name and price');
select is((select price_satang from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 2000::bigint, 'price edit persisted');
select throws_ok($$update public.products set is_active = false where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '42501', null, 'direct products.is_active update is denied');
select throws_ok($$update public.product_variants set is_active = false where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '42501', null, 'direct variants.is_active update is denied');
select throws_ok($$update public.product_variants set stock = 99 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '42501', null, 'direct stock update is denied');
select throws_ok($$update public.products set created_by = null where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '42501', null, 'audit columns are not writable');

-- ---------- inactive category ----------
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X","category_id":"cccccccc-0000-0000-0000-000000000002"}', '[{"name":"A","sku":"IC-1","price_satang":1}]')$$,
  'CATEGORY_INACTIVE', 'create_product rejects an inactive category');
select throws_ok($$update public.products set category_id = 'cccccccc-0000-0000-0000-000000000002' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'CATEGORY_INACTIVE', 'moving a product into an inactive category is rejected');
select lives_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"InCat","category_id":"cccccccc-0000-0000-0000-000000000001"}', '[{"name":"A","sku":"IC-2","price_satang":1}]')$$,
  'create_product accepts an active category');
select is((select count(*)::int from public.categories where not is_active), 1, 'inactive categories stay visible');

update public.categories set is_active = false where id = 'cccccccc-0000-0000-0000-000000000003';
select is((select is_active from public.products where id = 'aaaaaaaa-0000-0000-0000-000000000003'), true,
  'deactivating a category does not deactivate its products');
select lives_ok($$update public.products set name = 'P3 renamed' where id = 'aaaaaaaa-0000-0000-0000-000000000003'$$,
  'a product in a now-inactive category can still be edited');
select is((select category_id from public.products where id = 'aaaaaaaa-0000-0000-0000-000000000003'),
  'cccccccc-0000-0000-0000-000000000003'::uuid, 'and keeps its category');
select lives_ok($$update public.products set category_id = 'cccccccc-0000-0000-0000-000000000001' where id = 'aaaaaaaa-0000-0000-0000-000000000003'$$,
  'it can be moved to an active category');

-- ---------- create_product invariants ----------
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"NoVar"}', '[]')$$, 'VALIDATION', 'no variants is rejected');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"AllOff"}',
  '[{"name":"A","sku":"AO-1","price_satang":1,"is_active":false},{"name":"B","sku":"AO-2","price_satang":1,"is_active":false}]')$$,
  'VALIDATION', 'a product whose variants are all inactive is rejected');
select is((select count(*)::int from public.products where name in ('AllOff', 'NoVar')) + (select count(*)::int from public.product_variants where sku like 'AO-%'),
  0, 'rejected calls wrote no product and no variant');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"AO-3","price_satang":1,"is_active":"yes"}]')$$,
  'VALIDATION', 'non-boolean is_active is rejected');
select lives_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"Mixed"}',
  '[{"name":"A","sku":"MX-1","price_satang":1,"is_active":false},{"name":"B","sku":"MX-2","price_satang":1}]')$$,
  'one active variant is enough');
select is((select p.is_active::text || ':' || count(*) filter (where v.is_active) || '/' || count(*)
            from public.products p join public.product_variants v on v.product_id = p.id where p.name = 'Mixed' group by p.is_active),
  'true:1/2', 'product is active with one active and one inactive variant');

-- ---------- set_variant_active ----------
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', false) ->> 'is_active', 'false', 'deactivate a non-last variant');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000002', false) ->> 'is_active', 'false', 'deactivate another (CS-A-3 still active)');
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', (select id from public.product_variants where sku = 'CS-A-3'), false)$$,
  'LAST_ACTIVE_VARIANT', 'the last active variant of an active product cannot be deactivated');
select is((select is_active from public.product_variants where id = (select id from public.product_variants where sku = 'CS-A-3')), true, 'rejected call changed nothing');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', true) ->> 'is_active', 'true', 'reactivate');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', (select id from public.product_variants where sku = 'CS-A-3'), false) ->> 'is_active', 'false', 'now another one may go');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', (select id from public.product_variants where sku = 'CS-A-3'), false) ->> 'is_active', 'false', 'repeating an inactive->inactive change is harmless');
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', gen_random_uuid(), true)$$, 'NOT_FOUND', 'unknown variant');
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', null)$$, 'VALIDATION', 'null flag');
select is((select updated_by from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'),
  '22222222-2222-2222-2222-222222222222'::uuid, 'RPC change is audited from auth.uid()');

-- ---------- set_product_active ----------
select throws_ok($$select public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000002', true)$$,
  'NO_ACTIVE_VARIANT', 'cannot activate a product with no active variant');
select is((select is_active from public.products where id = 'aaaaaaaa-0000-0000-0000-000000000002'), false, 'it stayed inactive');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', true) ->> 'is_active', 'true', 'activate its variant (product still inactive)');
select is(public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000002', true) ->> 'is_active', 'true', 'now the product can be activated');
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', false)$$,
  'LAST_ACTIVE_VARIANT', 'its only variant is protected while the product is active');
select is(public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000002', false) ->> 'is_active', 'false', 'deactivating a product is always allowed');
select is(public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', false) ->> 'is_active', 'false',
  'an inactive product may have all variants inactive');
select throws_ok($$select public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', gen_random_uuid(), true)$$, 'NOT_FOUND', 'unknown product');
reset role;

-- ================= anon =================
set local role anon;
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', true)$$, '42501', null, 'anon: set_variant_active');
select throws_ok($$select public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000001', true)$$, '42501', null, 'anon: set_product_active');
reset role;

-- ================= inactive seller =================
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.set_variant_active('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', true)$$, 'FORBIDDEN', 'inactive seller: set_variant_active');
select throws_ok($$select public.set_product_active('ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000001', true)$$, 'FORBIDDEN', 'inactive seller: set_product_active');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"Z"}', '[{"name":"A","sku":"IN-9","price_satang":1}]')$$, 'FORBIDDEN', 'inactive seller: create_product');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Z', 'IN-8', 1)$$,
  '42501', null, 'inactive seller cannot insert a variant');
update public.products set name = 'hacked';
update public.product_variants set name = 'hacked', price_satang = 7;
update public.categories set name = 'hacked';
reset role;
select is((select count(*)::int from public.products where name = 'hacked')
        + (select count(*)::int from public.product_variants where name = 'hacked' or price_satang = 7)
        + (select count(*)::int from public.categories where name = 'hacked'), 0,
  'inactive seller direct updates changed nothing');

select * from finish();
rollback;
