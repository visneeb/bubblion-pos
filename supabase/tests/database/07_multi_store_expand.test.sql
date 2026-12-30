begin;
select plan(27);

-- M6B-1 / M6C-1 (final shape after 605): stores / store_members exist and are closed to clients, every business row belongs
-- to a Store, and the temporary legacy_fill_store trigger is gone: a client must say which Store it writes to.
-- Authorization is the Store membership model (604). Everything here rolls back.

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
select cmp_ok((select count(*)::int from public.stores), '>=', 1, 'at least one store exists');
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
select throws_ok($$select public.prevent_store_change()$$, '42501', null, 'the immutability trigger function is not callable by clients');
select throws_ok($$insert into public.categories (name) values ('NoStore')$$, '42501', null, 'a client insert without store_id is refused');
reset role;

-- ---------- the legacy fill is gone (605) ----------
select is((select count(*)::int from pg_proc where proname = 'legacy_fill_store' and pronamespace = 'public'::regnamespace), 0, 'legacy_fill_store no longer exists');
select is((select count(*)::int from pg_trigger where tgname = 'legacy_fill_store' and not tgisinternal), 0, 'no legacy_fill_store trigger remains');
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'settings' and column_name = 'id'), 0, 'settings.id is gone (store_id is the key)');
select throws_ok($$insert into public.categories (name) values ('NoStore')$$, '23502', null, 'as owner, a NULL store_id fails NOT NULL (nothing fills it any more)');
select throws_ok($$insert into public.settings (store_id) values (null)$$, '23502', null, 'settings: NULL store_id fails');

-- ---------- a second Store never mixes with the first ----------
insert into public.stores (id, name) values ('99999999-9999-4999-8999-999999999999', 'Second (test only)');
insert into public.categories (id, name, store_id) values ('cc000000-0000-0000-0000-0000000000b1', 'Explicit', '99999999-9999-4999-8999-999999999999');
select is((select store_id::text from public.categories where id = 'cc000000-0000-0000-0000-0000000000b1'),
  '99999999-9999-4999-8999-999999999999', 'an explicit store_id is kept');
select throws_ok($$update public.categories set store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81' where id = 'cc000000-0000-0000-0000-0000000000b1'$$,
  'P0001', 'STORE_IMMUTABLE', 'store_id cannot be moved afterwards');

select * from finish();
rollback;
