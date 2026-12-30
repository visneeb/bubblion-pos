begin;
select plan(10);
-- M6C-9: since 609 a key must be registered before checkout. t_checkout = register (idempotent) then the REAL checkout; test-only, rolled back with the file.
create function public.t_checkout(p_store uuid, p_key uuid, p_items jsonb, p_method text, p_cash bigint, p_total bigint) returns jsonb
language plpgsql as $f$ begin perform public.begin_checkout_attempt(p_store, p_key); return public.checkout(p_store, p_key, p_items, p_method, p_cash, p_total); end $f$;
grant execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) to authenticated;
revoke execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) from public, anon, service_role;

-- Replay is keyed by client_request_id. It must also be scoped to the authenticated seller:
-- the key being unguessable is not an authorization boundary.

insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222222', 'a@t.test'),
  ('44444444-4444-4444-4444-444444444444', 'b@t.test');

-- Store-membership model (M6C-1 604): one fixture Store; every fixture user is a member (Owner where the file used to make the
-- profile an owner). The Store becomes the DEFAULT store_id of the seven tables for the rest of this rolled-back transaction, so the
-- existing fixtures and direct inserts name it implicitly; explicit-Store behaviour is covered by 11_store_authorization / 12_store_storage.
insert into public.stores (id, name) values ('ffffffff-0000-4000-8000-0000000000f1', 'Fixture store');
insert into public.store_members (store_id, user_id, role) values
  ('ffffffff-0000-4000-8000-0000000000f1', '22222222-2222-2222-2222-222222222222', 'seller'),
  ('ffffffff-0000-4000-8000-0000000000f1', '44444444-4444-4444-4444-444444444444', 'seller');
insert into public.settings (store_id) values ('ffffffff-0000-4000-8000-0000000000f1') on conflict do nothing;
alter table public.categories alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.products alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.product_variants alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.orders alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.order_items alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
alter table public.stock_movements alter column store_id set default 'ffffffff-0000-4000-8000-0000000000f1';
insert into public.products (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'P');
insert into public.product_variants (id, product_id, name, sku, price_satang, stock) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'V1', 'R-1', 10000, 10);

-- ---------- seller A orders, then replays ----------
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;

select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 20000, 10000) ->> 'replayed',
  'false', 'seller A: first request creates the order');
select set_config('t.a_order', (public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 20000, 10000))::text, true);
select is(current_setting('t.a_order')::jsonb ->> 'replayed', 'true', 'seller A: same-seller replay is still an idempotent replay');
select is(current_setting('t.a_order')::jsonb ->> 'change_given_satang', '10000', 'seller A: replay returns the original order figures');

-- repeated same-seller replays never create a second order
select is((public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 20000, 10000) ->> 'order_no'),
  (current_setting('t.a_order')::jsonb ->> 'order_no'), 'seller A: a further replay returns the same order number');

-- ---------- seller B tries A's key ----------
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);

select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 20000, 10000)$$,
  null, 'VALIDATION', 'seller B: replaying seller A''s key is refused with the generic VALIDATION error (no order data in the message)');
select throws_ok($$select public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000001', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":3}]', 'promptpay_qr', 0, 30000)$$,
  null, 'VALIDATION', 'seller B: refused with a different payload too');

-- nothing leaked, nothing created, nothing deducted
reset role;
select is((select count(*)::int from public.orders where client_request_id = 'c5000000-0000-0000-0000-000000000001'), 1, 'still exactly one order for the key');
select is((select seller_id::text from public.orders where client_request_id = 'c5000000-0000-0000-0000-000000000001'), '22222222-2222-2222-2222-222222222222', 'the order still belongs to seller A');
select is((select stock from public.product_variants where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 9, 'B''s attempts deducted no stock');

-- B's own new key still works normally
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
set local role authenticated;
select is(public.t_checkout('ffffffff-0000-4000-8000-0000000000f1', 'c5000000-0000-0000-0000-000000000002', '[{"variant_id":"bbbbbbbb-0000-0000-0000-000000000001","quantity":1}]', 'cash', 10000, 10000) ->> 'replayed',
  'false', 'seller B: own fresh key creates an order');

select * from finish();
rollback;
