begin;
select plan(51);
-- M6C-1 step 604: Storage + path rules. Same fixture idea as 11.
create function public.t_affected(q text) returns int language plpgsql as $f$ declare n int; begin execute q; get diagnostics n = row_count; return n; end $f$;
select set_config('storage.allow_delete_query', 'true', true);
insert into auth.users (id, email) values ('a2000000-0000-4000-8000-000000000001','o-a@t.test'),('a2000000-0000-4000-8000-000000000002','s-a@t.test'),('a2000000-0000-4000-8000-000000000003','i-a@t.test'),('a2000000-0000-4000-8000-000000000004','g-a@t.test'),('a2000000-0000-4000-8000-000000000005','o-b@t.test'),('a2000000-0000-4000-8000-000000000006','nobody@t.test');
insert into public.stores (id, name) values ('c1000000-0000-4000-8000-00000000000a','Store A'),('c1000000-0000-4000-8000-00000000000b','Store B');
insert into public.store_members (store_id, user_id, role, is_active) values
  ('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000001','owner',true),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000002','seller',true),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000003','seller',false),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000004','seller',true),('c1000000-0000-4000-8000-00000000000b','a2000000-0000-4000-8000-000000000005','owner',true);
update public.profiles set is_active = false where id = 'a2000000-0000-4000-8000-000000000004';
insert into public.products (id, store_id, name) values ('9a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','Prod A'),('9b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','Prod B');
insert into public.product_variants (id, store_id, product_id, name, sku, price_satang) values
  ('7a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','9a000000-0000-4000-8000-00000000000a','Var A','SKU-A',1),('7b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','9b000000-0000-4000-8000-00000000000b','Var B','SKU-B',1);
insert into public.settings (store_id, promptpay_qr_url) values ('c1000000-0000-4000-8000-00000000000a','promptpay/test-qr.png'),('c1000000-0000-4000-8000-00000000000b',null);
-- existing objects: legacy (unprefixed) ones for A's product, new-shape ones for both Stores, one store-assets per Store + the legacy QR
insert into storage.objects (bucket_id, name) values
  ('product-images','products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000001.webp'),
  ('product-images','c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000002.webp'),
  ('product-images','c1000000-0000-4000-8000-00000000000b/products/9b000000-0000-4000-8000-00000000000b/d1000000-0000-4000-8000-000000000002.webp'),
  ('store-assets','promptpay/test-qr.png'),
  ('store-assets','c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000003.webp'),
  ('store-assets','c1000000-0000-4000-8000-00000000000b/promptpay/d1000000-0000-4000-8000-000000000003.webp') on conflict do nothing;

-- ===== product-images: INSERT =====
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, 'seller A uploads a Store A product image');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/variants/7a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.jpg')$$, 'seller A uploads a Store A variant image');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000b/products/9b000000-0000-4000-8000-00000000000b/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'seller A cannot upload into Store B');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9b000000-0000-4000-8000-00000000000b/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'Store A prefix on a Store B product is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000b/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'Store B prefix on a Store A product is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'a new legacy-shaped (unprefixed) upload is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.png')$$, '42501', null, 'png is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/not-a-uuid/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'a malformed id is refused without an error cast');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'anything.webp')$$, '42501', null, 'a free-form name is refused');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'inactive member cannot upload');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'globally inactive profile cannot upload');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('product-images', 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'account without membership cannot upload');
-- ===== product-images: SELECT / DELETE =====
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name like 'c1000000-0000-4000-8000-00000000000a/%'), 3, 'seller A lists the Store A objects');
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name = 'products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000001.webp'), 1, 'seller A reads the legacy object of a Store A product');
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and name like 'c1000000-0000-4000-8000-00000000000b/%'), 0, 'seller A lists no Store B object');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'product-images' and (name like 'c1000000-0000-4000-8000-00000000000a/%' or name like 'products/9a000000-0000-4000-8000-00000000000a/%')), 0, 'owner B lists no Store A object (new or legacy shape)');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'product-images'), 0, 'inactive member lists no product image');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'product-images'), 0, 'globally inactive profile lists no product image');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'product-images'), 0, 'account without membership lists no product image');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'product-images' and name = 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000002.webp'$q$), 0, 'owner B cannot delete a Store A object');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'product-images' and name = 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000002.webp'$q$), 1, 'seller A deletes an unreferenced Store A object');
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'product-images' and name = 'products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000001.webp'$q$), 1, 'seller A deletes an unreferenced legacy object of a Store A product');
select lives_ok($$update public.products set image_path = 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp' where id = '9a000000-0000-4000-8000-00000000000a'$$, 'a product accepts a Store-prefixed image path');
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'product-images' and name = 'c1000000-0000-4000-8000-00000000000a/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp'$q$), 0, 'a referenced object cannot be deleted');
select throws_ok($$update public.products set image_path = 'c1000000-0000-4000-8000-00000000000b/products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000004.webp' where id = '9a000000-0000-4000-8000-00000000000a'$$, '23514', null, 'a product refuses another Store prefix');
select lives_ok($$update public.products set image_path = 'products/9a000000-0000-4000-8000-00000000000a/d1000000-0000-4000-8000-000000000001.webp' where id = '9a000000-0000-4000-8000-00000000000a'$$, 'a product still accepts a legacy path');
select is(public.t_affected($q$update storage.objects set name = name || 'x' where bucket_id = 'product-images'$q$), 0, 'there is no UPDATE policy on product-images');
-- ===== store-assets =====
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000004.webp')$$, 'owner A uploads a Store A QR');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'c1000000-0000-4000-8000-00000000000b/promptpay/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'owner A cannot upload into Store B');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'promptpay/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'an unprefixed new upload is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'promptpay/test-qr.png')$$, '42501', null, 'the legacy name cannot be re-uploaded');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000004.png')$$, '42501', null, 'png is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'c1000000-0000-4000-8000-00000000000a/other/d1000000-0000-4000-8000-000000000004.webp')$$, '42501', null, 'a wrong folder is refused');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000001.webp')$$, '42501', null, 'a plain seller cannot upload a QR');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name like 'c1000000-0000-4000-8000-00000000000a/%'), 2, 'seller A reads the Store A QR objects');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png'), 0, 'seller A (a Store whose settings merely name the legacy path) does NOT read the legacy QR: it is Comic Square''s (606)');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name like 'c1000000-0000-4000-8000-00000000000b/%'), 0, 'seller A reads no Store B QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and (name like 'c1000000-0000-4000-8000-00000000000a/%' or name = 'promptpay/test-qr.png')), 0, 'owner B reads no Store A QR, nor the legacy QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets'), 0, 'inactive member reads no QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets'), 0, 'globally inactive profile reads no QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets'), 0, 'account without membership reads no QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000003.webp'$q$), 0, 'a plain seller cannot delete a QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000003.webp'$q$), 0, 'owner B cannot delete a Store A QR');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000003.webp'$q$), 1, 'owner A deletes an unreferenced Store A QR');
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png'$q$), 0, 'the legacy QR cannot be deleted (referenced)');
select lives_ok($$update public.settings set promptpay_qr_url = 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000004.webp' where store_id = 'c1000000-0000-4000-8000-00000000000a'$$, 'owner A points Store A settings at a prefixed QR');
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'c1000000-0000-4000-8000-00000000000a/promptpay/d1000000-0000-4000-8000-000000000004.webp'$q$), 0, 'the referenced QR cannot be deleted');
select is(public.t_affected($q$delete from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png'$q$), 0, 'the legacy QR still cannot be deleted by anyone through the API (even unreferenced)');
select throws_ok($$update public.settings set promptpay_qr_url = 'c1000000-0000-4000-8000-00000000000b/promptpay/d1000000-0000-4000-8000-000000000004.webp' where store_id = 'c1000000-0000-4000-8000-00000000000a'$$, '23514', null, 'settings refuse another Store prefix');
select throws_ok($$update public.settings set promptpay_qr_url = 'promptpay/d1000000-0000-4000-8000-000000000004.webp' where store_id = 'c1000000-0000-4000-8000-00000000000a'$$, '23514', null, 'settings refuse a new unprefixed path');
select is(public.t_affected($q$update storage.objects set name = name || 'x' where bucket_id = 'store-assets'$q$), 0, 'there is no UPDATE policy on store-assets');
select finish();
rollback;
