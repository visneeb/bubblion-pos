begin;
select plan(114);
-- M6C-9: since 609 a key must be registered before checkout. t_checkout = register (idempotent) then the REAL checkout; test-only, rolled back with the file.
create function public.t_checkout(p_store uuid, p_key uuid, p_items jsonb, p_method text, p_cash bigint, p_total bigint) returns jsonb
language plpgsql as $f$ begin perform public.begin_checkout_attempt(p_store, p_key); return public.checkout(p_store, p_key, p_items, p_method, p_cash, p_total); end $f$;
grant execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) to authenticated;
revoke execute on function public.t_checkout(uuid, uuid, jsonb, text, bigint, bigint) from public, anon, service_role;

-- M6C-1 step 604: Store-scoped authorization (policies, RPCs, immutability). Self-contained: stores A and B, seven users. Everything rolls back.
insert into auth.users (id, email) values
  ('a2000000-0000-4000-8000-000000000001','o-a@t.test'),('a2000000-0000-4000-8000-000000000002','s-a@t.test'),('a2000000-0000-4000-8000-000000000003','i-a@t.test'),('a2000000-0000-4000-8000-000000000004','g-a@t.test'),('a2000000-0000-4000-8000-000000000005','o-b@t.test'),('a2000000-0000-4000-8000-000000000006','nobody@t.test'),('a2000000-0000-4000-8000-000000000007','both@t.test');
insert into public.stores (id, name) values ('c1000000-0000-4000-8000-00000000000a','Store A'),('c1000000-0000-4000-8000-00000000000b','Store B');
insert into public.store_members (store_id, user_id, role, is_active) values
  ('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000001','owner',true),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000002','seller',true),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000003','seller',false),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000004','seller',true),
  ('c1000000-0000-4000-8000-00000000000b','a2000000-0000-4000-8000-000000000005','owner',true),('c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000007','seller',true),('c1000000-0000-4000-8000-00000000000b','a2000000-0000-4000-8000-000000000007','seller',true);
update public.profiles set is_active = false where id = 'a2000000-0000-4000-8000-000000000004';
insert into public.categories (id, store_id, name) values ('ca000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','Cat A'),('cb000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','Cat B');
insert into public.products (id, store_id, name, category_id) values
  ('9a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','Prod A','ca000000-0000-4000-8000-00000000000a'),
  ('9b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','Prod B','cb000000-0000-4000-8000-00000000000b');
insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values
  ('7a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','9a000000-0000-4000-8000-00000000000a','Var A','SKU-A',1000,10),
  ('7b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','9b000000-0000-4000-8000-00000000000b','Var B','SKU-B',1000,10);
insert into public.orders (id, store_id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang) values
  ('0a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000002','e1000000-0000-4000-8000-00000000000a','promptpay_qr',1000,1000),
  ('0b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','a2000000-0000-4000-8000-000000000005','e1000000-0000-4000-8000-00000000000b','promptpay_qr',1000,1000);
insert into public.order_items (id, store_id, order_id, variant_id, product_name, variant_name, sku, unit_price_satang, quantity, line_total_satang) values
  ('1a000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000a','0a000000-0000-4000-8000-00000000000a','7a000000-0000-4000-8000-00000000000a','Prod A','Var A','SKU-A',1000,1,1000),
  ('1b000000-0000-4000-8000-00000000000b','c1000000-0000-4000-8000-00000000000b','0b000000-0000-4000-8000-00000000000b','7b000000-0000-4000-8000-00000000000b','Prod B','Var B','SKU-B',1000,1,1000);
insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, order_item_id, performed_by) values
  ('c1000000-0000-4000-8000-00000000000a','7a000000-0000-4000-8000-00000000000a','sale',-1,11,10,'1a000000-0000-4000-8000-00000000000a','a2000000-0000-4000-8000-000000000002'),
  ('c1000000-0000-4000-8000-00000000000b','7b000000-0000-4000-8000-00000000000b','sale',-1,11,10,'1b000000-0000-4000-8000-00000000000b','a2000000-0000-4000-8000-000000000005');
insert into public.settings (store_id) values ('c1000000-0000-4000-8000-00000000000b');

create function public.t_affected(q text) returns int language plpgsql as $f$ declare n int; begin execute q; get diagnostics n = row_count; return n; end $f$;

-- ================= SELECT: members see their own Store only =================
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'categories' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of categories');
select is((select count(*)::int from public.categories where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of categories');
select is((select count(*)::int from public.products where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'products' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of products');
select is((select count(*)::int from public.products where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of products');
select is((select count(*)::int from public.product_variants where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'product_variants' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of product_variants');
select is((select count(*)::int from public.product_variants where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of product_variants');
select is((select count(*)::int from public.orders where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'orders' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of orders');
select is((select count(*)::int from public.orders where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of orders');
select is((select count(*)::int from public.order_items where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'order_items' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of order_items');
select is((select count(*)::int from public.order_items where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of order_items');
select is((select count(*)::int from public.stock_movements where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'stock_movements' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of stock_movements');
select is((select count(*)::int from public.stock_movements where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of stock_movements');
select is((select count(*)::int from public.settings where store_id = 'c1000000-0000-4000-8000-00000000000a'), (case 'settings' when 'settings' then 0 else 1 end), 'seller A sees Store A rows of settings');
select is((select count(*)::int from public.settings where store_id = 'c1000000-0000-4000-8000-00000000000b'), 0, 'seller A sees no Store B rows of settings');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories where store_id = 'c1000000-0000-4000-8000-00000000000a'), 0, 'owner B sees no Store A category');
select is((select count(*)::int from public.settings where store_id = 'c1000000-0000-4000-8000-00000000000b'), 1, 'owner B sees the Store B settings row');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories) + (select count(*)::int from public.products) + (select count(*)::int from public.product_variants) + (select count(*)::int from public.orders) + (select count(*)::int from public.order_items) + (select count(*)::int from public.stock_movements) + (select count(*)::int from public.settings where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 0, 'inactive member: sees nothing in Stores A or B');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories) + (select count(*)::int from public.products) + (select count(*)::int from public.product_variants) + (select count(*)::int from public.orders) + (select count(*)::int from public.order_items) + (select count(*)::int from public.stock_movements) + (select count(*)::int from public.settings where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 0, 'globally inactive profile: sees nothing in Stores A or B');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories) + (select count(*)::int from public.products) + (select count(*)::int from public.product_variants) + (select count(*)::int from public.orders) + (select count(*)::int from public.order_items) + (select count(*)::int from public.stock_movements) + (select count(*)::int from public.settings where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 0, 'account without membership: sees nothing in Stores A or B');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-0000000000ee","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.categories) + (select count(*)::int from public.products) + (select count(*)::int from public.product_variants) + (select count(*)::int from public.orders) + (select count(*)::int from public.order_items) + (select count(*)::int from public.stock_movements) + (select count(*)::int from public.settings where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 0, 'unknown signed-in id: sees nothing in Stores A or B');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000007","role":"authenticated"}', true); set local role authenticated;
select is((select count(distinct store_id)::int from public.orders where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 2, 'member of both Stores sees both');
select is((select count(*)::int from public.orders where store_id in ('c1000000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000b')), 2, 'and exactly their two orders');
-- ================= profiles: self and co-members only =================
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.profiles where id in ('a2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000004','a2000000-0000-4000-8000-000000000007')), 5, 'seller A reads own profile and A members (incl. inactive member / former)');
select is((select count(*)::int from public.profiles where id in ('a2000000-0000-4000-8000-000000000005','a2000000-0000-4000-8000-000000000006')), 0, 'seller A cannot read Store-B-only or unrelated profiles');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.profiles where id <> 'a2000000-0000-4000-8000-000000000006' and id in ('a2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000005')), 0, 'a non-member reads no other profile');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.profiles), 0, 'a globally inactive profile reads no profile at all');
-- ================= direct writes =================
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$update public.products set description = 'x' where store_id = 'c1000000-0000-4000-8000-00000000000a'$q$), 1, 'seller A updates a Store A product');
select is(public.t_affected($q$update public.products set description = 'x' where store_id = 'c1000000-0000-4000-8000-00000000000b'$q$), 0, 'seller A updates no Store B product');
select throws_ok($$update public.products set store_id = 'c1000000-0000-4000-8000-00000000000b' where store_id = 'c1000000-0000-4000-8000-00000000000a'$$, '42501', null, 'store_id cannot be updated by clients');
select lives_ok($$insert into public.categories (store_id, name) values ('c1000000-0000-4000-8000-00000000000a', 'New A')$$, 'seller A inserts a category into Store A');
select throws_ok($$insert into public.categories (store_id, name) values ('c1000000-0000-4000-8000-00000000000b', 'New B')$$, '42501', null, 'seller A cannot insert a category into Store B');
select throws_ok($$insert into public.categories (name) values ('No store')$$, null, null, 'an insert without a store fails closed (NO_STORE_CONTEXT before 605, RLS violation after)');
select lives_ok($$insert into public.product_variants (store_id, product_id, name, sku, price_satang) values ('c1000000-0000-4000-8000-00000000000a', '9a000000-0000-4000-8000-00000000000a', 'V2', 'SKU-A2', 5)$$, 'seller A inserts a variant into Store A');
select throws_ok($$insert into public.product_variants (store_id, product_id, name, sku, price_satang) values ('c1000000-0000-4000-8000-00000000000b', '9b000000-0000-4000-8000-00000000000b', 'V3', 'SKU-B3', 5)$$, '42501', null, 'seller A cannot insert a variant into Store B');
select throws_ok($$insert into public.product_variants (store_id, product_id, name, sku, price_satang) values ('c1000000-0000-4000-8000-00000000000a', '9b000000-0000-4000-8000-00000000000b', 'V4', 'SKU-A4', 5)$$, '23503', null, 'a Store A variant cannot hang on a Store B product (composite key)');
select throws_ok($$delete from public.categories where store_id = 'c1000000-0000-4000-8000-00000000000a'$$, '42501', null, 'clients cannot delete categories');
select throws_ok($$insert into public.products (store_id, name) values ('c1000000-0000-4000-8000-00000000000a', 'direct')$$, '42501', null, 'clients cannot insert products directly (create_product only)');
select throws_ok($$insert into public.settings (store_id) values ('c1000000-0000-4000-8000-00000000000a')$$, '42501', null, 'a seller cannot create settings');
select is(public.t_affected($q$update public.settings set promptpay_qr_url = null where store_id = 'c1000000-0000-4000-8000-00000000000b'$q$), 0, 'a seller of another Store updates no settings');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$insert into public.settings (store_id) values ('c1000000-0000-4000-8000-00000000000a')$$, 'owner A creates the Store A settings row');
select throws_ok($$insert into public.settings (store_id) values ('c1000000-0000-4000-8000-00000000000b')$$, '42501', null, 'owner A cannot create settings for Store B');
select is(public.t_affected($q$update public.settings set promptpay_qr_url = null where store_id = 'c1000000-0000-4000-8000-00000000000a'$q$), 1, 'owner A updates Store A settings');
select is(public.t_affected($q$update public.settings set promptpay_qr_url = null where store_id = 'c1000000-0000-4000-8000-00000000000b'$q$), 0, 'owner A updates no Store B settings');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$update public.settings set promptpay_qr_url = null where store_id = 'c1000000-0000-4000-8000-00000000000a'$q$), 0, 'a plain seller updates no settings');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$update public.categories set name = 'zzz' where store_id = 'c1000000-0000-4000-8000-00000000000a'$q$), 0, 'an inactive member updates nothing');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is(public.t_affected($q$update public.categories set name = 'zzz' where store_id = 'c1000000-0000-4000-8000-00000000000a'$q$), 0, 'a globally inactive profile updates nothing');
-- ================= RPCs =================
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$select public.preview_checkout('c1000000-0000-4000-8000-00000000000a', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]')$$, 'preview in own Store');
select throws_ok($$select public.preview_checkout('c1000000-0000-4000-8000-00000000000b', '[{"variant_id":"7b000000-0000-4000-8000-00000000000b","quantity":1}]')$$, 'P0001', 'FORBIDDEN', 'preview in another Store is FORBIDDEN');
select throws_ok($$select public.preview_checkout(null, '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]')$$, 'P0001', 'FORBIDDEN', 'preview with a NULL Store is FORBIDDEN');
select is((public.preview_checkout('c1000000-0000-4000-8000-00000000000a', '[{"variant_id":"7b000000-0000-4000-8000-00000000000b","quantity":1}]') -> 'lines' -> 0 ->> 'problem'), 'NOT_FOUND', 'another Store variant in a Store A cart is NOT_FOUND');
select is((public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000001', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":2}]', 'promptpay_qr', null, 2000) ->> 'replayed'), 'false', 'checkout in own Store');
select is((select store_id from public.orders where client_request_id = 'f1000000-0000-4000-8000-000000000001'), 'c1000000-0000-4000-8000-00000000000a'::uuid, 'the order carries the Store');
select is((select count(*)::int from public.order_items i join public.orders o on o.id = i.order_id where o.client_request_id = 'f1000000-0000-4000-8000-000000000001' and i.store_id = 'c1000000-0000-4000-8000-00000000000a'), 1, 'its item carries the Store');
select is((select count(*)::int from public.stock_movements where store_id = 'c1000000-0000-4000-8000-00000000000a' and type = 'sale' and delta = -2), 1, 'its stock movement carries the Store');
select is((public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000001', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":2}]', 'promptpay_qr', null, 2000) ->> 'replayed'), 'true', 'same-key replay in the same Store works');
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000002', '[{"variant_id":"7b000000-0000-4000-8000-00000000000b","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'FORBIDDEN', 'checkout in another Store is FORBIDDEN');
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000003', '[{"variant_id":"7b000000-0000-4000-8000-00000000000b","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'NOT_FOUND', 'checkout of another Store variant is NOT_FOUND');
select is((select stock from public.product_variants where id = '7a000000-0000-4000-8000-00000000000a'), 8, 'only the own variant stock moved');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000007","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000001', '[{"variant_id":"7b000000-0000-4000-8000-00000000000b","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'VALIDATION', 'another seller key is VALIDATION');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-00000000000b', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'VALIDATION', 'a key that belongs to a Store B order is VALIDATION');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-0000000000aa', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'FORBIDDEN', 'inactive member: checkout is FORBIDDEN');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-0000000000aa', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'FORBIDDEN', 'globally inactive profile: checkout is FORBIDDEN');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000006","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-0000000000aa', '[{"variant_id":"7a000000-0000-4000-8000-00000000000a","quantity":1}]', 'promptpay_qr', null, 1000)$$, 'P0001', 'FORBIDDEN', 'account without membership: checkout is FORBIDDEN');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.cancel_order('c1000000-0000-4000-8000-00000000000a', '0b000000-0000-4000-8000-00000000000b', 'x')$$, 'P0001', 'NOT_FOUND', 'cancel of another Store order is NOT_FOUND');
select throws_ok($$select public.cancel_order('c1000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000ff', 'x')$$, 'P0001', 'NOT_FOUND', 'cancel of an unknown order is NOT_FOUND (same answer)');
select is((public.cancel_order('c1000000-0000-4000-8000-00000000000a', '0a000000-0000-4000-8000-00000000000a', 'test') ->> 'status'), 'cancelled', 'cancel in own Store');
select throws_ok($$select public.cancel_order('c1000000-0000-4000-8000-00000000000b', '0b000000-0000-4000-8000-00000000000b', 'x')$$, 'P0001', 'FORBIDDEN', 'cancel naming a Store the caller is not in is FORBIDDEN');
select throws_ok($$select public.cancel_order('c1000000-0000-4000-8000-00000000000b', '0a000000-0000-4000-8000-00000000000a', 'x')$$, 'P0001', 'FORBIDDEN', 'cancel of an own-Store order through the wrong Store id is FORBIDDEN');
select is((select count(*)::int from public.stock_movements where store_id = 'c1000000-0000-4000-8000-00000000000a' and type = 'cancel_restore'), 1, 'the restore movement carries the Store');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.adjust_stock('c1000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-00000000000a', 'add', 1, 'x')$$, 'P0001', 'FORBIDDEN', 'adjust_stock naming a Store the caller is not in is FORBIDDEN');
select throws_ok($$select public.set_variant_active('c1000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-00000000000a', false)$$, 'P0001', 'FORBIDDEN', 'set_variant_active naming a foreign Store is FORBIDDEN');
select throws_ok($$select public.set_product_active('c1000000-0000-4000-8000-00000000000a', '9a000000-0000-4000-8000-00000000000a', false)$$, 'P0001', 'FORBIDDEN', 'set_product_active naming a foreign Store is FORBIDDEN');
select throws_ok($$select public.adjust_stock('c1000000-0000-4000-8000-00000000000b', '7a000000-0000-4000-8000-00000000000a', 'add', 1, 'x')$$, 'P0001', 'NOT_FOUND', 'adjust_stock on another Store variant is NOT_FOUND');
select throws_ok($$select public.set_variant_active('c1000000-0000-4000-8000-00000000000b', '7a000000-0000-4000-8000-00000000000a', false)$$, 'P0001', 'NOT_FOUND', 'set_variant_active cross-Store is NOT_FOUND');
select throws_ok($$select public.set_product_active('c1000000-0000-4000-8000-00000000000b', '9a000000-0000-4000-8000-00000000000a', false)$$, 'P0001', 'NOT_FOUND', 'set_product_active cross-Store is NOT_FOUND');
select is((public.adjust_stock('c1000000-0000-4000-8000-00000000000b', '7b000000-0000-4000-8000-00000000000b', 'add', 3, 'x') ->> 'stock')::int, 13, 'adjust_stock in own Store');
select is((select store_id from public.stock_movements where type = 'adjust_add' and variant_id = '7b000000-0000-4000-8000-00000000000b'), 'c1000000-0000-4000-8000-00000000000b'::uuid, 'the adjustment movement carries the Store');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.set_variant_active('c1000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-00000000000a', false)$$, 'P0001', 'FORBIDDEN', 'an inactive member cannot toggle a variant');
select throws_ok($$select public.adjust_stock('c1000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-00000000000a', 'add', 1, 'x')$$, 'P0001', 'FORBIDDEN', 'an inactive member cannot adjust stock');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select public.adjust_stock('c1000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-00000000000a', 'add', 1, 'x')$$, 'P0001', 'FORBIDDEN', 'a globally inactive profile is FORBIDDEN');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$select public.create_product('c1000000-0000-4000-8000-00000000000a', '{"name":"RPC prod","category_id":"ca000000-0000-4000-8000-00000000000a"}', '[{"name":"V","sku":"RPC-1","price_satang":100,"stock":2}]')$$, 'create_product in own Store');
select is((select store_id from public.products where name = 'RPC prod'), 'c1000000-0000-4000-8000-00000000000a'::uuid, 'the product carries the Store');
select is((select count(*)::int from public.stock_movements where store_id = 'c1000000-0000-4000-8000-00000000000a' and type = 'initial'), 1, 'its initial stock movement carries the Store');
select throws_ok($$select public.create_product('c1000000-0000-4000-8000-00000000000b', '{"name":"X"}', '[{"name":"V","sku":"RPC-2","price_satang":100}]')$$, 'P0001', 'FORBIDDEN', 'create_product in another Store is FORBIDDEN');
select throws_ok($$select public.create_product('c1000000-0000-4000-8000-00000000000a', '{"name":"X","category_id":"cb000000-0000-4000-8000-00000000000b"}', '[{"name":"V","sku":"RPC-3","price_satang":100}]')$$, 'P0001', 'VALIDATION', 'a Store B category is VALIDATION');
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1) ->> 'order_count')::int, 1, 'dashboard counts only Store A completed orders');
select throws_ok($$select public.dashboard_summary('c1000000-0000-4000-8000-00000000000b', current_date - 1, current_date + 1)$$, 'P0001', 'FORBIDDEN', 'dashboard of another Store is FORBIDDEN');
select throws_ok($$select public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1, 'a2000000-0000-4000-8000-000000000007')$$, 'P0001', 'FORBIDDEN', 'a seller cannot ask for another seller''s dashboard');
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1, 'a2000000-0000-4000-8000-000000000002') ->> 'order_count')::int, 1, 'a seller may name themself');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000007","role":"authenticated"}', true); set local role authenticated;
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1) ->> 'order_count')::int, 0, 'a seller only sees their own sales: another seller of the Store has none');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true); set local role authenticated;
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1) ->> 'order_count')::int, 1, 'owner: the whole Store');
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1, 'a2000000-0000-4000-8000-000000000002') ->> 'order_count')::int, 1, 'owner can filter to one seller');
select is((public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1, 'a2000000-0000-4000-8000-000000000007') ->> 'order_count')::int, 0, 'owner filtering a seller without sales gets 0');
select throws_ok($$select public.dashboard_summary('c1000000-0000-4000-8000-00000000000a', current_date - 1, current_date + 1, 'a2000000-0000-4000-8000-000000000005')$$, 'P0001', 'VALIDATION', 'owner: a seller filter from another Store is VALIDATION');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
-- direct inserts (RLS): members write only their own Store, store_id is client-supplied, and cannot be changed afterwards
select lives_ok($$insert into public.categories (name, store_id) values ('Direct A', 'c1000000-0000-4000-8000-00000000000a')$$, 'a seller may insert a category into their Store');
select throws_ok($$insert into public.categories (name, store_id) values ('Direct B', 'c1000000-0000-4000-8000-00000000000b')$$, '42501', null, 'a seller cannot insert a category into another Store');
select throws_ok($$insert into public.settings (store_id) values ('c1000000-0000-4000-8000-00000000000a')$$, '42501', null, 'a seller cannot insert settings');
select throws_ok($$update public.categories set store_id = 'c1000000-0000-4000-8000-00000000000b' where name = 'Direct A'$$, '42501', null, 'store_id cannot be updated by a client (no column privilege; the trigger is the second line)');
select is((public.t_affected($$update public.categories set name = 'Hack' where store_id = 'c1000000-0000-4000-8000-00000000000b'$$)), 0, 'a seller cannot update another Store''s rows');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000005","role":"authenticated"}', true); set local role authenticated;
select lives_ok($$update public.settings set promptpay_qr_url = null where store_id = 'c1000000-0000-4000-8000-00000000000b'$$, 'an owner can update their Store settings');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.my_stores()), 1, 'my_stores lists only own active Stores');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000007","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.my_stores()), 2, 'my_stores lists both Stores of a two-Store member');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000003","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.my_stores()), 0, 'my_stores is empty for an inactive membership');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000004","role":"authenticated"}', true); set local role authenticated;
select is((select count(*)::int from public.my_stores()), 0, 'my_stores is empty for a globally inactive profile');
-- ================= privileges =================
reset role; set local role anon;
select throws_ok($$select public.my_stores()$$, '42501', null, 'anon cannot call my_stores');
select throws_ok($$select public.t_checkout('c1000000-0000-4000-8000-00000000000a', gen_random_uuid(), '[]', 'cash', 0, 0)$$, '42501', null, 'anon cannot call checkout');
select throws_ok($$select public.shares_store_with('a2000000-0000-4000-8000-000000000002')$$, '42501', null, 'anon cannot call shares_store_with');
reset role; select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true); set local role authenticated;
select throws_ok($$select * from public.price_cart('c1000000-0000-4000-8000-00000000000a', '[]')$$, '42501', null, 'price_cart stays internal');
select throws_ok($$select public.checkout(gen_random_uuid(), '[]', 'cash', 0, 0)$$, '42883', null, 'the old checkout signature no longer exists');
select throws_ok($$select public.cancel_order('0a000000-0000-4000-8000-00000000000a', 'x')$$, '42883', null, 'the old cancel_order signature no longer exists');
select throws_ok($$select public.dashboard_summary(current_date, current_date)$$, '42883', null, 'the old dashboard_summary signature no longer exists');
reset role;
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('checkout','preview_checkout','price_cart','create_product','dashboard_summary','cancel_order','adjust_stock','set_product_active','set_variant_active')), 9, 'exactly one overload each of the nine replaced RPCs');
select throws_ok($$update public.products set store_id = 'c1000000-0000-4000-8000-00000000000b' where id = '9a000000-0000-4000-8000-00000000000a'$$, 'P0001', 'STORE_IMMUTABLE', 'even the table owner cannot move a row to another Store');
select is((select count(*)::int from pg_policies where schemaname in ('public','storage') and (coalesce(qual,'') ~ 'is_(active_seller|owner)\(\)' or coalesce(with_check,'') ~ 'is_(active_seller|owner)\(\)')), 2, 'only profiles read_co_members / update_own_name still use the global helper');
select * from finish();
rollback;
