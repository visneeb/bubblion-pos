begin;
select plan(27);
-- M6C-9: since 609 a key must be registered before checkout. t_checkout = register (idempotent) then the REAL checkout; test-only, rolled back with the file.
create function public.t_checkout(p_store uuid, p_key uuid, p_items jsonb, p_method text, p_cash bigint, p_total bigint) returns jsonb
language plpgsql as $f$ begin perform public.begin_checkout_attempt(p_store, p_key); return public.checkout(p_store, p_key, p_items, p_method, p_cash, p_total); end $f$;
grant execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) to authenticated;
revoke execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) from public, anon, service_role;

-- Store-membership model (M6C-1 604). Independent of the real data: the fixture creates its own Store (S1) with its own
-- members, so counts and totals are scoped to that Store and the file also passes on a database that holds real orders.
-- fixtures (as postgres): an owner, a seller and a seller whose profile is inactive; profiles come from the auth trigger
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@t.test'),
  ('22222222-2222-2222-2222-222222222222', 'seller@t.test'),
  ('33333333-3333-3333-3333-333333333333', 'gone@t.test');
update public.profiles set is_active = false where id = '33333333-3333-3333-3333-333333333333';
insert into public.stores (id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'POS test store');
insert into public.store_members (store_id, user_id, role) values
  ('ffffffff-0000-4000-8000-0000000000f1', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('ffffffff-0000-4000-8000-0000000000f1', '22222222-2222-2222-2222-222222222222', 'seller'),
  ('ffffffff-0000-4000-8000-0000000000f1', '33333333-3333-3333-3333-333333333333', 'seller');
insert into public.settings (store_id) values ('ffffffff-0000-4000-8000-0000000000f1');

insert into public.products (id, store_id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'ffffffff-0000-4000-8000-0000000000f1', 'P');
insert into public.products (id, store_id, name, is_active) values ('aaaaaaaa-0000-0000-0000-000000000002', 'ffffffff-0000-4000-8000-0000000000f1', 'Off', false);
insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000001', 'V1', 'T-1', 10000, 3),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'ffffffff-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000002', 'V2', 'T-2', 5000, 9);

select is((select count(*)::int from public.profiles where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333')), 3,
  'trigger created a profile per auth user');

-- anon has nothing
set local role anon;
select throws_ok($$select * from public.products$$, '42501', null, 'anon cannot read products');
select throws_ok($$select public.preview_checkout('ffffffff-0000-4000-8000-0000000000f1', '[]'::jsonb)$$, '42501', null, 'anon cannot call RPCs');
reset role;

-- inactive profile: blocked even though the membership row is active
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.products), 0, 'inactive seller sees no rows');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', gen_random_uuid(), '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 10000, 10000)$$,
  'FORBIDDEN', 'inactive seller cannot check out');
reset role;

-- seller
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;

select throws_ok($$update public.product_variants set stock = 99 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$,
  '42501', null, 'direct stock update is denied');
select throws_ok($$insert into public.orders (store_id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang)
  values ('ffffffff-0000-4000-8000-0000000000f1', '22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'cash', 0, 0)$$,
  '42501', null, 'direct order insert is denied');
select throws_ok($$update public.profiles set role = 'owner' where id = '22222222-2222-2222-2222-222222222222'$$,
  '42501', null, 'seller cannot change own role');
select throws_ok($$insert into public.categories (store_id, name, created_by) values ('ffffffff-0000-4000-8000-0000000000f1', 'x', '11111111-1111-1111-1111-111111111111')$$,
  '42501', null, 'spoofed created_by is rejected');
insert into public.categories (store_id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'Cat');
select is((select created_by from public.categories where name = 'Cat' and store_id = 'ffffffff-0000-4000-8000-0000000000f1'), '22222222-2222-2222-2222-222222222222'::uuid,
  'created_by comes from auth.uid()');

update public.settings set promptpay_qr_url = 'evil' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), null, 'seller cannot change settings');

select is(public.preview_checkout('ffffffff-0000-4000-8000-0000000000f1', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":2},{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]') ->> 'total_satang',
  '30000', 'preview merges duplicate lines and prices from the database');

select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 10000, 9999)$$,
  'PRICE_CHANGED', 'stale expected total is rejected');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 5000, 10000)$$,
  'INSUFFICIENT_CASH', 'short cash is rejected');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000002","quantity":1}]', 'cash', 5000, 5000)$$,
  'PRODUCT_INACTIVE', 'inactive product is rejected');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":4}]', 'cash', 40000, 40000)$$,
  'OUT_OF_STOCK', 'over-stock is rejected');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 3,
  'failed checkouts changed nothing');

select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000002', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":3}]', 'cash', 50000, 30000) ->> 'change_given_satang',
  '20000', 'checkout succeeds with correct change');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 0, 'stock deducted');
select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-000000000002', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":3}]', 'cash', 50000, 30000) ->> 'replayed',
  'true', 'same client_request_id returns the same order');
select is((select count(*)::int from public.orders where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 1, 'retry created no duplicate order');

select throws_ok($$select public.cancel_order('ffffffff-0000-4000-8000-0000000000f1', (select id from public.orders where store_id = 'ffffffff-0000-4000-8000-0000000000f1' limit 1), '   ')$$,
  'REASON_REQUIRED', 'cancel needs a reason');
select public.cancel_order('ffffffff-0000-4000-8000-0000000000f1', (select id from public.orders where store_id = 'ffffffff-0000-4000-8000-0000000000f1' limit 1), 'customer changed mind');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 3, 'cancel restored stock');
select throws_ok($$select public.cancel_order('ffffffff-0000-4000-8000-0000000000f1', (select id from public.orders where store_id = 'ffffffff-0000-4000-8000-0000000000f1' limit 1), 'again')$$,
  'ALREADY_CANCELLED', 'second cancel is rejected');

select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', 'remove', 10, 'oops')$$,
  'VALIDATION', 'stock cannot go negative');

select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', current_date - 1, current_date + 1) ->> 'revenue_satang', '0',
  'cancelled orders are excluded from revenue');

reset role;

-- the Owner can write settings
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp', 'owner can change settings');
reset role;

select * from finish();
rollback;
