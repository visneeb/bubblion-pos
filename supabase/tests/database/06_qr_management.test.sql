-- M5 phase 5A: owner-only PromptPay QR management (migration 20260101000500).
-- Runs in one rolled-back transaction, so the local test QR (settings value and object) is never changed.
-- It does not assume an empty database: it sets the state it needs as postgres, inside the transaction.
begin;
select plan(47);

-- ---------- fixtures (as postgres) ----------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@t.test'),
  ('22222222-2222-2222-2222-222222222222', 'seller@t.test'),
  ('44444444-4444-4444-4444-444444444444', 'gone-owner@t.test');

-- Store-membership model (M6C-1 604): one fixture Store; every fixture user is a member (Owner where the file used to make the
-- profile an owner). The Store becomes the DEFAULT store_id of the seven tables for the rest of this rolled-back transaction, so the
-- existing fixtures and direct inserts name it implicitly; explicit-Store behaviour is covered by 11_store_authorization / 12_store_storage.
insert into public.stores (id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'Fixture store');
insert into public.store_members (store_id, user_id, role) values
  ('ffffffff-0000-4000-8000-0000000000f1', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('ffffffff-0000-4000-8000-0000000000f1', '22222222-2222-2222-2222-222222222222', 'seller'),
  ('ffffffff-0000-4000-8000-0000000000f1', '44444444-4444-4444-4444-444444444444', 'owner');
insert into public.settings (store_id) values ('ffffffff-0000-4000-8000-0000000000f1') on conflict do nothing;
alter table public.categories alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.products alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.product_variants alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.orders alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.order_items alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.stock_movements alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
update public.profiles set is_active = false where id = '44444444-4444-4444-4444-444444444444';

-- the legacy object and setting exist locally; make that explicit (no-op there, creates them on an empty database)
insert into storage.objects (bucket_id, name) values ('store-assets', 'promptpay/test-qr.png') on conflict do nothing;
update public.settings set promptpay_qr_url = 'promptpay/test-qr.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';

select set_config('storage.allow_delete_query', 'true', true);

-- ---------- bucket and policies ----------
select is((select public from storage.buckets where id = 'store-assets'), false, 'store-assets is private');
select is((select file_size_limit from storage.buckets where id = 'store-assets'), 1048576::bigint, 'store-assets limit is 1 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'store-assets'), array['image/webp', 'image/jpeg'], 'store-assets accepts only webp and jpeg');
select is((select string_agg(cmd, ',' order by cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'store\_assets\_%'),
  'DELETE,INSERT,SELECT', 'store-assets has insert, select and delete policies and no update policy');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png'), 1,
  'legacy PNG object is still stored under the narrower bucket rules');

-- ---------- setting path constraint (as postgres, so only the CHECK can say no) ----------
select lives_ok($$update public.settings set promptpay_qr_url = 'promptpay/test-qr.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, 'CHECK: the exact legacy PNG value stays valid');
select lives_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, 'CHECK: new webp path is valid');
select lives_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, 'CHECK: new jpg path is valid');
select lives_ok($$update public.settings set promptpay_qr_url = null where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, 'CHECK: NULL (removal) is valid');
select throws_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: a new PNG path is rejected');
select throws_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/test-qr2.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: a near-miss of the legacy value is rejected');
select throws_ok($$update public.settings set promptpay_qr_url = 'https://example.com/qr.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: a URL is rejected');
select throws_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/../x/aaaaaaaa-6666-4666-8666-666666666661.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: a path with .. is rejected');
select throws_ok($$update public.settings set promptpay_qr_url = 'products/aaaaaaaa-6666-4666-8666-666666666661.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: another folder is rejected');
select throws_ok($$update public.settings set promptpay_qr_url = '' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'CHECK: an empty string is rejected');

-- ================= owner =================
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp')$$, 'owner can upload a new webp QR');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg')$$, 'owner can upload a new jpg QR');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666664.png')$$, '42501', null, 'owner cannot upload a new PNG');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'promptpay/test-qr.png')$$, '42501', null, 'owner cannot re-upload the legacy PNG name');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'qr.webp')$$, '42501', null, 'owner cannot upload outside promptpay/');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/x.webp')$$, '42501', null, 'owner cannot upload a non-uuid name');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/sub/aaaaaaaa-6666-4666-8666-666666666663.webp')$$, '42501', null, 'owner cannot upload into a subfolder');

update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp', 'owner can set the QR');
select throws_ok($$update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '23514', null, 'owner cannot set a PNG path');

-- replacement: new object first, then the setting, then the old object may go
select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp')$$, 'owner uploads the replacement');
-- no overwrite: upsert, in-place update and rename all fail
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp')
  on conflict (bucket_id, name collate "C", version) do update set metadata = '{"hacked":true}'$$, '42501', null, 'owner cannot overwrite an object by upsert');
update storage.objects set metadata = '{"hacked":true}'::jsonb where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp';
update storage.objects set name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666669.webp' where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp';
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp' and metadata ->> 'hacked' is null), 1,
  'in-place update and rename of a QR object change nothing');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
-- the old object is still referenced: delete refused
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp';
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp'), 1, 'owner cannot delete the referenced object');
update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp';
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666661.webp'), 0, 'owner can delete the old object once it is unreferenced');
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp';
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp'), 1, 'owner cannot delete the new referenced object');
reset role;

-- state now: setting = ...663.webp (referenced), ...662.jpg stored and unreferenced

-- ================= seller =================
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp', 'seller can read the QR setting');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp'), 1, 'seller can read the QR object (checkout signs it)');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666665.webp')$$, '42501', null, 'seller cannot upload a valid QR path');
update public.settings set promptpay_qr_url = null where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp', 'seller cannot clear the setting');
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg';
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg'), 1, 'seller cannot delete an unreferenced QR object');
update storage.objects set metadata = '{"hacked":true}'::jsonb where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp';
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and metadata ->> 'hacked' is not null), 0, 'seller cannot overwrite a QR object');

-- ================= anonymous =================
set local role anon;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666666.webp')$$, '42501', null, 'anon cannot upload');
select throws_ok($$update public.settings set promptpay_qr_url = null where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '42501', null, 'anon cannot change the setting');
select throws_ok($$select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'$$, '42501', null, 'anon cannot read the setting');
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg';
reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg'), 1, 'anon cannot delete a QR object');

-- ================= inactive owner =================
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666667.webp')$$, '42501', null, 'inactive owner cannot upload');
update public.settings set promptpay_qr_url = null where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg';
reset role;
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp', 'inactive owner cannot change the setting');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666662.jpg'), 1, 'inactive owner cannot delete a QR object');

-- ================= owner: removal and the legacy exception =================
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
update public.settings set promptpay_qr_url = null where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), null, 'owner can remove the QR (PromptPay becomes unavailable)');
delete from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp';
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/aaaaaaaa-6666-4666-8666-666666666663.webp'), 0, 'owner can delete the removed QR object');
update public.settings set promptpay_qr_url = 'promptpay/test-qr.png' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'promptpay/test-qr.png', 'owner can still select the legacy PNG');
delete from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png';
reset role; select is((select count(*)::int from storage.objects where bucket_id = 'store-assets' and name = 'promptpay/test-qr.png'), 1, 'the referenced legacy PNG cannot be deleted (checked as superuser: since 606 a non-Comic-Square owner cannot even see it)');
reset role;

select * from finish();
rollback;
