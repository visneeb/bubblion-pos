-- M3b: product and variant images, on the Store model (M6C-1 604: new objects live under <store-id>/products|variants/...).
begin;
select plan(60);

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

insert into public.products (id, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'P1'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'P2');
insert into public.product_variants (id, product_id, name, sku, price_satang, stock) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'V1', 'IMG-1', 1000, 1),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'V2', 'IMG-2', 1000, 1);

-- ---------- structure ----------
select is((select count(*)::int from information_schema.columns
           where table_schema = 'public' and table_name in ('products', 'product_variants')
             and column_name = 'image_path' and is_nullable = 'YES'), 2, 'image_path exists on both tables and is nullable');

-- CHECK: a row can only point into its own folder (checked even for postgres)
select lives_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'product accepts its own path');
select lives_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000002/dddddddd-1111-4111-8111-111111111112.jpg' where id = 'aaaaaaaa-0000-0000-0000-000000000002'$$,
  'jpg fallback extension is accepted');
select throws_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000002/dddddddd-1111-4111-8111-111111111113.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '23514', null, 'product cannot point into another product''s folder');
select throws_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/variants/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111113.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '23514', null, 'product cannot use the variants prefix');
select throws_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111113.png' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '23514', null, 'png extension is rejected');
select throws_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/not-a-uuid.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '23514', null, 'non-uuid file name is rejected');
select throws_ok($$update public.products set image_path = 'https://evil.example/x.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  '23514', null, 'an external URL cannot be stored');
select lives_ok($$update public.product_variants set image_path = 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  'variant accepts its own path');
select throws_ok($$update public.product_variants set image_path = 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000002/dddddddd-2222-4222-8222-222222222222.webp' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '23514', null, 'variant cannot point at another variant''s folder');
select throws_ok($$update public.product_variants set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222223.webp' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '23514', null, 'variant cannot use the products prefix');

-- grants: exactly one new updatable column, never insertable, nothing else loosened
select is(has_column_privilege('authenticated', 'public.products', 'image_path', 'update')
      and has_column_privilege('authenticated', 'public.product_variants', 'image_path', 'update'), true,
  'authenticated can update image_path on both tables');
select is(has_column_privilege('authenticated', 'public.products', 'image_path', 'insert')
       or has_column_privilege('authenticated', 'public.product_variants', 'image_path', 'insert'), false,
  'image_path is not insertable');
select is(has_column_privilege('anon', 'public.products', 'image_path', 'update')
       or has_column_privilege('anon', 'public.product_variants', 'image_path', 'update'), false,
  'anon cannot update image_path');
select is(has_column_privilege('authenticated', 'public.products', 'is_active', 'update')
       or has_column_privilege('authenticated', 'public.product_variants', 'is_active', 'update')
       or has_column_privilege('authenticated', 'public.product_variants', 'stock', 'update'), false,
  'existing restrictions are unchanged (is_active, stock)');

-- ---------- bucket and policies ----------
select is((select public from storage.buckets where id = 'product-images'), true, 'product-images is public');
select is((select file_size_limit from storage.buckets where id = 'product-images'), 1048576::bigint, 'product-images limit is 1 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'product-images'), array['image/webp', 'image/jpeg'], 'only webp and jpeg are allowed');
select is((select public from storage.buckets where id = 'store-assets'), false, 'store-assets is still private');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'store\_assets\_%'), 3,
  'store-assets keeps its three policies (read, insert, delete; M5 removed update)');
select is((select string_agg(cmd, ',' order by cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'product\_images\_%'),
  'DELETE,INSERT,SELECT', 'product-images has insert, select and delete policies and no update policy');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'ALL'
           and (qual ilike '%product-images%' or with_check ilike '%product-images%')), 0, 'no catch-all policy covers product-images');

-- ================= active seller =================
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp')$$,
  'seller can upload to an existing product folder');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp')$$,
  'seller can upload to an existing variant folder');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000002/dddddddd-3333-4333-8333-333333333331.webp')$$,
  'seller can upload an unreferenced object for P2');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-0000000000ff/dddddddd-3333-4333-8333-333333333332.webp')$$,
  '42501', null, 'cannot upload for a product that does not exist');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-0000000000ff/dddddddd-3333-4333-8333-333333333332.webp')$$,
  '42501', null, 'cannot upload for a variant that does not exist');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-3333-4333-8333-333333333332.webp')$$,
  '42501', null, 'a variant id under the products folder is rejected');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-3333-4333-8333-333333333332.png')$$,
  '42501', null, 'wrong extension is rejected');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'anything.webp')$$,
  '42501', null, 'a path outside the folder scheme is rejected');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/not-a-uuid/dddddddd-3333-4333-8333-333333333332.webp')$$,
  '42501', null, 'a malformed folder id is rejected without a cast error');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-3333-4333-8333-333333333332.webp')$$,
  '42501', null, 'seller still cannot write to store-assets');

-- seller points rows at the uploaded files
select lives_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'seller can set a product image_path');
select lives_ok($$update public.product_variants set image_path = 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  'seller can set a variant image_path');
select throws_ok($$update public.product_variants set stock = 99 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '42501', null, 'seller still cannot write stock directly');

-- requirement B: clearing the product image leaves every variant image alone
select lives_ok($$update public.products set image_path = null where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'seller can clear a product image');
select is((select image_path from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'),
  'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp', 'variant with its own image is unchanged');
select is((select image_path from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000002'), null, 'variant without an image is unchanged');
select lives_ok($$update public.products set image_path = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp' where id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'product image set again');

-- delete: referenced files survive, unreferenced files can go.
-- The Storage API sets this flag for its own deletes; storage.protect_delete blocks plain SQL deletes without it.
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'product-images' and name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp';
select is((select count(*)::int from storage.objects where name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-1111-4111-8111-111111111111.webp'), 1,
  'a product-referenced object cannot be deleted');
delete from storage.objects where bucket_id = 'product-images' and name = 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp';
select is((select count(*)::int from storage.objects where name = 'ffffffff-0000-4000-8000-0000000000f1/variants/bbbbbbbb-0000-0000-0000-000000000001/dddddddd-2222-4222-8222-222222222221.webp'), 1,
  'a variant-referenced object cannot be deleted');
delete from storage.objects where bucket_id = 'product-images' and name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000002/dddddddd-3333-4333-8333-333333333331.webp';
select is((select count(*)::int from storage.objects where name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000002/dddddddd-3333-4333-8333-333333333331.webp'), 0,
  'an unreferenced object can be deleted');

-- immutable: no update, so no row is touched
update storage.objects set name = name || 'x' where bucket_id = 'product-images';
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name like '%.webpx'), 0,
  'objects cannot be updated (no UPDATE policy)');
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name like '%/dddddddd-%'), 2, 'seller can list the bucket (two fixture objects remain)');
reset role;

-- ================= anon =================
set local role anon;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-3333-4333-8333-333333333333.webp')$$,
  '42501', null, 'anon cannot upload');
select is((select count(*)::int from storage.objects where bucket_id = 'product-images'), 0, 'anon cannot list the bucket');
delete from storage.objects where bucket_id = 'product-images'; -- no policy for anon: removes nothing (checked at the end)
select throws_ok($$update public.products set image_path = null$$, '42501', null, 'anon cannot update products');
reset role;

-- ================= inactive seller =================
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-3333-4333-8333-333333333334.webp')$$,
  '42501', null, 'inactive seller cannot upload');
select is((select count(*)::int from storage.objects where bucket_id = 'product-images'), 0, 'inactive seller cannot list');
delete from storage.objects where bucket_id = 'product-images'; -- policy requires an active seller: removes nothing (checked at the end)
reset role;

-- the object counts are unchanged by all the denied attempts
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name like '%/dddddddd-%'), 2, 'denied attempts changed nothing');

-- ================= closeout negative controls (M3b closeout) =================
-- The delete denials above used objects that were also *referenced*, so the reference rule alone would have denied
-- them. Here the targets are unreferenced, so only the role / path / bucket rules can be what denies the delete.
-- U1: valid unreferenced product-images object. L1: product-images object with an invalid path (only postgres can
-- create it). S1: a store-assets object.
insert into storage.objects (bucket_id, name) values
  ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp'),
  ('product-images', 'loose-invalid-path.webp'),
  ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp');

select set_config('storage.allow_delete_query', 'true', true);

set local role anon;
delete from storage.objects where name in ('ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp', 'loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets'), 0, 'anon cannot list store-assets');
reset role;
select is((select count(*)::int from storage.objects where name in ('ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp', 'loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp')), 3,
  'anon cannot delete an UNREFERENCED object, an invalid-path object or a store-assets object');

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
set local role authenticated;
delete from storage.objects where name in ('ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp', 'loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp');
reset role;
select is((select count(*)::int from storage.objects where name in ('ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp', 'loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp')), 3,
  'inactive seller cannot delete an UNREFERENCED object (membership of the Store on the delete and select policies)');

select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;
delete from storage.objects where name in ('loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp'), 1, 'seller can still read the store-assets objects of their own Store');
reset role;
select is((select count(*)::int from storage.objects where name in ('loose-invalid-path.webp', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/dddddddd-5555-4555-8555-555555555555.webp')), 2,
  'active seller cannot delete an invalid-path object or a store-assets object');
set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'qr-seller.webp')$$,
  '42501', null, 'active seller still cannot write to store-assets');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', E'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444442.webp\n')$$,
  '42501', null, 'a trailing newline cannot slip past the path pattern');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/AAAAAAAA-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444443.webp')$$,
  '42501', null, 'an upper-case folder id is rejected');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/../dddddddd-4444-4444-8444-444444444444.webp')$$,
  '42501', null, 'a path with .. is rejected');

-- positive control: the same seller CAN delete the unreferenced valid object, so the denials above are not vacuous
delete from storage.objects where name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp';
select is((select count(*)::int from storage.objects where name = 'ffffffff-0000-4000-8000-0000000000f1/products/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-4444-4444-8444-444444444441.webp'), 0,
  'positive control: active seller deletes the unreferenced valid object');

select * from finish();
rollback;
