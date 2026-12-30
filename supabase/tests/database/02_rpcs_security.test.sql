begin;
select plan(102);
-- M6C-9: since 609 a key must be registered before checkout. t_checkout = register (idempotent) then the REAL checkout; test-only, rolled back with the file.
create function public.t_checkout(p_store uuid, p_key uuid, p_items jsonb, p_method text, p_cash bigint, p_total bigint) returns jsonb
language plpgsql as $f$ begin perform public.begin_checkout_attempt(p_store, p_key); return public.checkout(p_store, p_key, p_items, p_method, p_cash, p_total); end $f$;
grant execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) to authenticated;
revoke execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) from public, anon, service_role;

-- ---------- fixtures (as postgres) ----------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@t.test'),
  ('22222222-2222-2222-2222-222222222222', 'seller@t.test'),
  ('33333333-3333-3333-3333-333333333333', 'gone@t.test');

-- Store-membership model (M6C-1 604): one fixture Store; every fixture user is a member (Owner where the file used to make the
-- profile an owner). The Store becomes the DEFAULT store_id of the seven tables for the rest of this rolled-back transaction, so the
-- existing fixtures and direct inserts name it implicitly; explicit-Store behaviour is covered by 11_store_authorization / 12_store_storage.
insert into public.stores (id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'Fixture store');
insert into public.store_members (store_id, user_id, role) values
  ('ffffffff-0000-4000-8000-0000000000f1', '11111111-1111-1111-1111-111111111111', 'owner'),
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

insert into public.products (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'P');
insert into public.product_variants (id, product_id, name, sku, price_satang, stock) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'V1', 'F-1', 10000, 10),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'V2', 'F-2', 5000, 3),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'V3', 'F-3', 100, 10);

-- a fixed order to aim inactive-seller cancel attempts at
insert into public.orders (id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang)
values ('dddddddd-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 0, 0);

-- orders around Bangkok midnight (UTC+7). Totals are powers of two so a wrong day shows up in the sum.
insert into public.orders (seller_id, client_request_id, payment_method, subtotal_satang, total_satang, created_at) values
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 1,  1,  '2026-03-01 16:59:59+00'),  -- Mar 1 23:59:59 BKK
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 2,  2,  '2026-03-01 17:00:00+00'),  -- Mar 2 00:00:00 BKK
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 4,  4,  '2026-03-02 16:59:59+00'),  -- Mar 2 23:59:59 BKK
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 8,  8,  '2026-03-02 17:00:00+00'),  -- Mar 3 00:00:00 BKK
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 16, 16, '2026-03-01 20:00:00+00');  -- Mar 2 03:00 BKK (still Mar 1 in UTC)
insert into public.orders (seller_id, client_request_id, payment_method, subtotal_satang, total_satang, created_at,
                           status, cancel_reason, cancelled_by, cancelled_at) values
  ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'promptpay_qr', 64, 64, '2026-03-02 05:00:00+00',
   'cancelled', 'test', '22222222-2222-2222-2222-222222222222', now());

-- ---------- structural security checks ----------
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
              and p.proname not in ('adjust_stock', 'cancel_order', 'checkout', 'create_product',
                                    'dashboard_summary', 'is_active_seller', 'is_owner', 'is_store_member', 'is_store_owner',
                                    'begin_checkout_attempt', 'discard_checkout_attempt', 'find_order_by_request_key', 'is_store_member_writable', 'is_store_owner_writable', 't_checkout', 'init_store_settings', 'my_stores', 'set_store_active', 'shares_store_with', 'preview_checkout',
                                    'set_product_active', 'set_variant_active', 'add_store_member', 'update_store_member', 'list_store_members', 'add_store_member_by_email', 'suggest_member_emails', 'create_store')),
  0, 'authenticated can execute only the intended public functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')),
  0, 'anon can execute no public function');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosecdef
              and not coalesce('search_path=""' = any (p.proconfig), false)),
  0, 'every SECURITY DEFINER function pins search_path to empty');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0, 'RLS is enabled on every public table');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'select,insert,update,delete')),
  0, 'anon has no table privileges');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'delete')),
  0, 'authenticated cannot delete from any table');
select is((select count(*)::int from unnest(array['orders', 'order_items', 'stock_movements']) t
            where has_table_privilege('authenticated', 'public.' || t, 'insert,update')),
  0, 'authenticated cannot write orders, order_items or stock_movements');
select ok(not has_column_privilege('authenticated', 'public.product_variants', 'stock', 'insert,update'),
  'stock column is not writable by authenticated');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'role', 'insert,update')
      and not has_column_privilege('authenticated', 'public.profiles', 'is_active', 'insert,update')
      and not has_table_privilege('authenticated', 'public.profiles', 'insert'),
  'role / is_active are not writable and profiles cannot be inserted by authenticated');
select is((select array_agg(tablename::text order by tablename) from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public'),
  array['categories', 'product_variants', 'products'], 'realtime publishes only catalogue tables');
select is((select public from storage.buckets where id = 'store-assets'), false, 'store-assets bucket is private');
select ok((select file_size_limit is not null and allowed_mime_types is not null from storage.buckets where id = 'store-assets'),
  'store-assets bucket has size and mime limits');

-- ================= seller =================
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;

-- ---------- adjust_stock ----------
select is(public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'add', 5, 'delivery') ->> 'stock', '15', 'add increases stock');
select is((select type || ':' || delta || ':' || stock_before || '->' || stock_after from public.stock_movements
            where variant_id = 'bbbbbbbb-0000-0000-0000-000000000003' and type = 'adjust_add'),
  'adjust_add:5:10->15', 'add is recorded');
select is((select performed_by from public.stock_movements where variant_id = 'bbbbbbbb-0000-0000-0000-000000000003' and type = 'adjust_add'),
  '22222222-2222-2222-2222-222222222222'::uuid, 'movement performed_by comes from auth.uid()');
select is(public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'set', 4, 'recount') ->> 'stock', '4', 'set replaces stock');
select is((select type || ':' || delta || ':' || stock_before || '->' || stock_after from public.stock_movements
            where variant_id = 'bbbbbbbb-0000-0000-0000-000000000003' and type = 'adjust_set'),
  'adjust_set:-11:15->4', 'set is recorded with the real delta');
select is(public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'remove', 1, 'damaged') ->> 'stock', '3', 'remove decreases stock');
select is((select type || ':' || delta || ':' || stock_before || '->' || stock_after from public.stock_movements
            where variant_id = 'bbbbbbbb-0000-0000-0000-000000000003' and type = 'adjust_remove'),
  'adjust_remove:-1:4->3', 'remove is recorded');
select is(public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'set', 0, 'sold out elsewhere') ->> 'stock', '0', 'set to zero is allowed');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'remove', 1, 'too many')$$,
  'VALIDATION', 'remove below zero is rejected');
select is((select count(*)::int from public.stock_movements where variant_id = 'bbbbbbbb-0000-0000-0000-000000000003'), 4,
  'rejected adjustment wrote no movement');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'add', 1, '  ')$$,
  'REASON_REQUIRED', 'adjustment needs a reason');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'bogus', 1, 'x')$$,
  'VALIDATION', 'unknown mode is rejected');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'add', 0, 'x')$$,
  'VALIDATION', 'add 0 is rejected');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000003', 'set', -1, 'x')$$,
  'VALIDATION', 'negative quantity is rejected');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', gen_random_uuid(), 'add', 1, 'x')$$,
  'NOT_FOUND', 'unknown variant is rejected');

-- ---------- create_product ----------
select lives_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', 
  '{"name":"Multi","description":"d"}',
  '[{"name":"A","sku":"M-A","price_satang":1000,"stock":5},
    {"name":"B","sku":"  M-B  ","price_satang":2000},
    {"name":"C","sku":"M-C","price_satang":3000,"stock":2}]')$$, 'create_product with several variants');
select is((select count(*)::int from public.product_variants v join public.products p on p.id = v.product_id where p.name = 'Multi'), 3,
  'all three variants exist');
select is((select sku from public.product_variants where name = 'B' and product_id = (select id from public.products where name = 'Multi')),
  'M-B', 'SKU is trimmed');
select is((select count(*)::int from public.stock_movements m join public.product_variants v on v.id = m.variant_id
            join public.products p on p.id = v.product_id where p.name = 'Multi' and m.type = 'initial'),
  2, 'initial movement only for variants that start with stock');
select is((select sum(v.stock)::int from public.product_variants v join public.products p on p.id = v.product_id where p.name = 'Multi'),
  7, 'initial stock is applied');
select is((select created_by from public.products where name = 'Multi'), '22222222-2222-2222-2222-222222222222'::uuid,
  'created_by comes from auth.uid()');

select set_config('t.products', (select count(*) from public.products)::text, true);
select set_config('t.variants', (select count(*) from public.product_variants)::text, true);
select set_config('t.movements', (select count(*) from public.stock_movements)::text, true);

select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"DUP","price_satang":1},{"name":"B","sku":"DUP","price_satang":1}]')$$,
  'DUPLICATE_SKU', 'duplicate SKU within one request');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"F-1","price_satang":1}]')$$,
  'DUPLICATE_SKU', 'duplicate of an existing SKU');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"   ","price_satang":1}]')$$,
  'VALIDATION', 'blank SKU');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","price_satang":1}]')$$,
  'VALIDATION', 'missing SKU');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"Z-1","price_satang":"abc"}]')$$,
  'VALIDATION', 'non-numeric price');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"Z-1","price_satang":-5}]')$$,
  'VALIDATION', 'negative price');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"A","sku":"Z-1","price_satang":1,"stock":1.5}]')$$,
  'VALIDATION', 'fractional stock');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[]')$$, 'VALIDATION', 'no variants');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"  "}', '[{"name":"A","sku":"Z-2","price_satang":1}]')$$,
  'VALIDATION', 'blank product name');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X","category_id":"nope"}', '[{"name":"A","sku":"Z-3","price_satang":1}]')$$,
  'VALIDATION', 'malformed category id');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X","category_id":"99999999-9999-9999-9999-999999999999"}', '[{"name":"A","sku":"Z-4","price_satang":1}]')$$,
  'VALIDATION', 'unknown category id');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"X"}', '[{"name":"OK","sku":"Z-5","price_satang":1,"stock":2},{"name":"Bad","sku":"F-2","price_satang":1}]')$$,
  'DUPLICATE_SKU', 'failure on a later variant');
select is((select count(*) from public.products)::text || '/' || (select count(*) from public.product_variants)::text || '/' || (select count(*) from public.stock_movements)::text,
  current_setting('t.products') || '/' || current_setting('t.variants') || '/' || current_setting('t.movements'),
  'failed create_product calls left no product, variant or movement behind');

select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang) values ('aaaaaaaa-0000-0000-0000-000000000001', 'D', 'F-1', 1)$$,
  '23505', null, 'direct insert with duplicate SKU is rejected');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang) values ('aaaaaaaa-0000-0000-0000-000000000001', 'D', '  ', 1)$$,
  '23514', null, 'direct insert with blank SKU is rejected');
select throws_ok($$insert into public.product_variants (product_id, name, sku, price_satang, stock) values ('aaaaaaaa-0000-0000-0000-000000000001', 'D', 'D-1', 1, 50)$$,
  '42501', null, 'direct insert cannot set stock');
select throws_ok($$update public.categories set updated_by = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'updated_by cannot be spoofed');

-- ---------- QR checkout ----------
select set_config('t.orders', (select count(*) from public.orders)::text, true);
select public.preview_checkout('ffffffff-0000-4000-8000-0000000000f1', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]');
select is((select count(*) from public.orders)::text, current_setting('t.orders'), 'preview (pending QR) creates no order');

select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-0000000000a1', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'promptpay_qr', 99999, 10000) ->> 'replayed',
  'false', 'QR confirmation creates the order');
select is((select payment_method || ':' || total_satang || ':' || coalesce(cash_received_satang::text, 'null') || ':' || coalesce(change_given_satang::text, 'null')
            from public.orders where client_request_id = 'c0000000-0000-0000-0000-0000000000a1'),
  'promptpay_qr:10000:null:null', 'QR order stores the payment method and ignores client cash fields');
select is((select product_name || '/' || variant_name || '/' || sku || '/' || unit_price_satang || '/' || quantity
            from public.order_items where order_id = (select id from public.orders where client_request_id = 'c0000000-0000-0000-0000-0000000000a1')),
  'P/V1/F-1/10000/1', 'order item snapshots name, SKU and price');
select is((select count(*)::int from public.stock_movements m join public.order_items i on i.id = m.order_item_id
            where m.type = 'sale' and i.order_id = (select id from public.orders where client_request_id = 'c0000000-0000-0000-0000-0000000000a1')),
  1, 'one sale movement linked to the order item');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 9, 'stock deducted once');

select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-0000000000a1', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'promptpay_qr', null, 10000) ->> 'replayed',
  'true', 'repeated confirmation replays the original order');
select is((select count(*)::int from public.orders where client_request_id = 'c0000000-0000-0000-0000-0000000000a1'), 1, 'no duplicate order');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 9, 'replay did not deduct stock again');

select set_config('t.snap', (select (select count(*) from public.orders) || '/' || (select count(*) from public.order_items) || '/'
  || (select count(*) from public.stock_movements) || '/' || (select sum(stock) from public.product_variants)), true);
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-0000000000a2',
  '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1},{"variant_id":"bbbbbbbb-0000-0000-0000-000000000002","quantity":99}]',
  'promptpay_qr', null, 10000)$$, 'OUT_OF_STOCK', 'one short line fails the whole QR checkout');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c0000000-0000-0000-0000-0000000000a3',
  '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'promptpay_qr', null, 1)$$,
  'PRICE_CHANGED', 'QR checkout with a stale total fails');
select is((select (select count(*) from public.orders) || '/' || (select count(*) from public.order_items) || '/'
  || (select count(*) from public.stock_movements) || '/' || (select sum(stock) from public.product_variants)), current_setting('t.snap'),
  'failed checkouts left no order, item, movement or stock change');
select is((select count(*)::int from public.orders where client_request_id in ('c0000000-0000-0000-0000-0000000000a2', 'c0000000-0000-0000-0000-0000000000a3')),
  0, 'failed checkouts left no order for their request ids');

-- ---------- dashboard_summary: Bangkok calendar days ----------
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-02', '2026-03-02') ->> 'revenue_satang', '22', 'Mar 2 (BKK) = 00:00 BKK + 23:59 BKK + 03:00 BKK orders');
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-01', '2026-03-01') ->> 'revenue_satang', '1', 'Mar 1 (BKK) holds only the 23:59:59 order');
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-03', '2026-03-03') ->> 'revenue_satang', '8', 'Mar 3 (BKK) starts at 17:00 UTC');
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-01', '2026-03-03') ->> 'revenue_satang', '31', 'range is inclusive of both days');
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-02', '2026-03-02') ->> 'order_count', '3', 'order count matches the day');
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-02', '2026-03-02') ->> 'cancelled_count', '1', 'cancelled order is counted separately');
set local timezone = 'Pacific/Auckland';
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-02', '2026-03-02') ->> 'revenue_satang', '22', 'result does not depend on the session time zone (Auckland)');
set local timezone = 'America/Los_Angeles';
select is(public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-01', '2026-03-01') ->> 'revenue_satang', '1', 'result does not depend on the session time zone (Los Angeles)');
reset timezone;
select throws_ok($$select public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-03', '2026-03-01')$$, 'VALIDATION', 'reversed range is rejected');

-- ---------- owner-only settings / storage (as seller) ----------
select throws_ok($$insert into public.settings (promptpay_qr_url) values ('evil')$$, '42501', null, 'seller cannot insert settings');
select throws_ok($$delete from public.settings$$, '42501', null, 'seller cannot delete settings');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'qr.png')$$,
  '42501', null, 'seller cannot upload to store-assets');
select throws_ok($$update public.profiles set is_active = true where id = '33333333-3333-3333-3333-333333333333'$$,
  '42501', null, 'seller cannot reactivate another user');
select throws_ok($$update public.profiles set role = 'owner'$$, '42501', null, 'seller cannot promote anyone');
select throws_ok($$insert into public.profiles (id, display_name, role) values (gen_random_uuid(), 'x', 'owner')$$,
  '42501', null, 'seller cannot insert a profile');
reset role;

-- ================= owner =================
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$insert into storage.objects (bucket_id, name) values ('store-assets', 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp')$$, 'owner can upload the QR image');
update public.settings set promptpay_qr_url = 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp', 'owner can set the PromptPay QR');
reset role;

-- ================= seller reads / cannot touch what the owner set =================
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp', 'seller can read the QR setting');
update public.settings set promptpay_qr_url = 'evil' where store_id = 'ffffffff-0000-4000-8000-0000000000f1';
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp', 'seller update of the QR setting changes nothing');
select is((select count(*)::int from storage.objects where bucket_id = 'store-assets'), 1, 'seller can read the QR image');
reset role;

-- ================= inactive seller =================
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_active_seller(), false, 'is_active_seller is false');
select throws_ok($$select public.preview_checkout('ffffffff-0000-4000-8000-0000000000f1', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]')$$, 'FORBIDDEN', 'inactive: preview_checkout');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', gen_random_uuid(), '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'promptpay_qr', null, 10000)$$, 'FORBIDDEN', 'inactive: checkout');
select throws_ok($$select public.cancel_order('ffffffff-0000-4000-8000-0000000000f1', 'dddddddd-0000-0000-0000-000000000001', 'x')$$, 'FORBIDDEN', 'inactive: cancel_order');
select throws_ok($$select public.adjust_stock('ffffffff-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-0000-0000-000000000001', 'add', 1, 'x')$$, 'FORBIDDEN', 'inactive: adjust_stock');
select throws_ok($$select public.create_product('ffffffff-0000-4000-8000-0000000000f1', '{"name":"Z"}', '[{"name":"A","sku":"IN-1","price_satang":1}]')$$, 'FORBIDDEN', 'inactive: create_product');
select throws_ok($$select public.dashboard_summary('ffffffff-0000-4000-8000-0000000000f1', '2026-03-01', '2026-03-01')$$, 'FORBIDDEN', 'inactive: dashboard_summary');
select is((select count(*)::int from public.orders) + (select count(*)::int from public.product_variants)
        + (select count(*)::int from public.settings) + (select count(*)::int from public.profiles)
        + (select count(*)::int from storage.objects where bucket_id = 'store-assets'), 0, 'inactive seller reads nothing');
select throws_ok($$insert into public.categories (name) values ('inactive')$$, '42501', null, 'inactive seller cannot insert');
select throws_ok($$update public.profiles set is_active = true where id = '33333333-3333-3333-3333-333333333333'$$, '42501', null, 'inactive seller cannot reactivate self');
update public.product_variants set price_satang = 1;
update public.profiles set display_name = 'hacked';
reset role;
select is((select count(*)::int from public.product_variants where price_satang = 1), 0, 'inactive seller update changed no variant');
select isnt((select display_name from public.profiles where id = '33333333-3333-3333-3333-333333333333'), 'hacked', 'inactive seller cannot rename self');

-- inactive owner loses owner rights
update public.profiles set is_active = false where id = '11111111-1111-1111-1111-111111111111';
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_owner(), false, 'inactive owner is not an owner');
update public.settings set promptpay_qr_url = 'by-inactive-owner';
reset role;
select is((select promptpay_qr_url from public.settings where store_id = 'ffffffff-0000-4000-8000-0000000000f1'), 'ffffffff-0000-4000-8000-0000000000f1/promptpay/eeeeeeee-5555-4555-8555-555555555551.webp', 'inactive owner cannot change settings');


-- ================= EXECUTE grants (M6C-1 604; default privileges review) =================
-- This database grants EXECUTE on every new function to anon, authenticated and service_role through default privileges.
-- The replaced RPCs keep the ACL their predecessors had (service_role came from those defaults; it bypasses RLS anyway);
-- the functions added by 603 / 604 are authenticated-only on purpose. Do not make them uniform without a decision.
select is((select string_agg(proname, ',' order by proname) from pg_proc p where pronamespace = 'public'::regnamespace
            and has_function_privilege('service_role', p.oid, 'execute')),
  'adjust_stock,cancel_order,check_product_category,checkout,create_product,dashboard_summary,handle_new_user,is_active_seller,is_owner,preview_checkout,price_cart,set_audit,set_product_active,set_variant_active,touch_settings',
  'service_role keeps exactly the pre-604 EXECUTE set (nothing added, nothing removed)');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname = 'price_cart'
            and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute'))), 0,
  'price_cart stays internal (no client EXECUTE)');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('is_store_member', 'is_store_owner', 'my_stores', 'shares_store_with', 'prevent_store_change')
            and (has_function_privilege('service_role', oid, 'execute') or has_function_privilege('anon', oid, 'execute'))), 0,
  'the 603 / 604 helpers are not executable by anon or service_role');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname = 'prevent_store_change'
            and has_function_privilege('authenticated', oid, 'execute')), 0, 'the immutability trigger function is not callable');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('checkout', 'preview_checkout', 'price_cart', 'create_product', 'dashboard_summary', 'cancel_order',
                            'adjust_stock', 'set_product_active', 'set_variant_active') and proargnames[1] = 'p_store_id'), 9,
  'all nine Store-aware RPCs take p_store_id first, one overload each');

select * from finish();
rollback;
