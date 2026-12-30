begin;
select plan(30);

-- M6C-1 step 2 (20260101000603): is_store_member / is_store_owner. Self-contained fixtures (two new stores, six new
-- users), independent of the real Comic Square memberships. Nothing uses the helpers yet. Everything rolls back.

insert into auth.users (id, email) values
  ('a1000000-0000-4000-8000-000000000001', 'h-owner@t.test'),
  ('a1000000-0000-4000-8000-000000000002', 'h-seller@t.test'),
  ('a1000000-0000-4000-8000-000000000003', 'h-inactive-member@t.test'),
  ('a1000000-0000-4000-8000-000000000004', 'h-inactive-profile@t.test'),
  ('a1000000-0000-4000-8000-000000000005', 'h-other-store@t.test'),
  ('a1000000-0000-4000-8000-000000000006', 'h-nobody@t.test');
insert into public.stores (id, name) values
  ('b1000000-0000-4000-8000-00000000000a', 'Helper store A'),
  ('b1000000-0000-4000-8000-00000000000b', 'Helper store B');
insert into public.store_members (store_id, user_id, role, is_active) values
  ('b1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'owner', true),
  ('b1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000002', 'seller', true),
  ('b1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000003', 'seller', false),
  ('b1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000004', 'owner', true),
  ('b1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000005', 'owner', true);
update public.profiles set is_active = false where id = 'a1000000-0000-4000-8000-000000000004';

-- ---------- definition and privileges ----------
select is((select count(*)::int from pg_proc where oid in ('public.is_store_member(uuid)'::regprocedure, 'public.is_store_owner(uuid)'::regprocedure)
            and prosecdef and provolatile = 's' and proconfig = array['search_path=""'] and prorettype = 'boolean'::regtype), 2,
  'both helpers are STABLE SECURITY DEFINER boolean functions with an empty search_path');
select is((select count(*)::int from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.oid in ('public.is_store_member(uuid)'::regprocedure, 'public.is_store_owner(uuid)'::regprocedure)
              and a.grantee = 0 and a.privilege_type = 'EXECUTE'), 0, 'PUBLIC has no EXECUTE');
select is(has_function_privilege('anon', 'public.is_store_member(uuid)', 'execute') or has_function_privilege('anon', 'public.is_store_owner(uuid)', 'execute'),
  false, 'anon has no EXECUTE');
select is(has_function_privilege('service_role', 'public.is_store_member(uuid)', 'execute') or has_function_privilege('service_role', 'public.is_store_owner(uuid)', 'execute'),
  false, 'service_role has no EXECUTE');
select is(has_function_privilege('authenticated', 'public.is_store_member(uuid)', 'execute') and has_function_privilege('authenticated', 'public.is_store_owner(uuid)', 'execute'),
  true, 'authenticated has EXECUTE');
select is((select count(*)::int from pg_proc where oid in ('public.is_store_member(uuid)'::regprocedure, 'public.is_store_owner(uuid)'::regprocedure)
            and prosrc ~ 'auth\.uid\(\)'), 2, 'both read the caller from auth.uid()');

-- ---------- results per user ----------
-- owner of A
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), true, 'owner: member of A');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), true, 'owner: owner of A');
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000b'), false, 'owner of A: not a member of B');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000b'), false, 'owner of A: not an owner of B');
select is(public.is_store_member(null), false, 'NULL store id: member is false (not NULL)');
select is(public.is_store_owner(null), false, 'NULL store id: owner is false (not NULL)');
select is(public.is_store_member('00000000-0000-4000-8000-0000000000ff'), false, 'unknown store id: false');
reset role;
-- seller of A
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), true, 'seller: member of A');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), false, 'seller: not an owner of A');
reset role;
-- inactive membership
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'inactive membership: not a member');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), false, 'inactive membership: not an owner');
reset role;
-- active owner membership but globally inactive profile
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'globally inactive profile: not a member');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), false, 'globally inactive profile: not an owner');
reset role;
-- member of another store only
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'member of B only: not a member of A');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), false, 'owner of B only: not an owner of A');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000b'), true, 'owner of B: owner of B');
reset role;
-- account without any membership
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'no membership: not a member');
reset role;
-- a signed-in id with no account at all
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-0000000000ee","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'unknown user: not a member');
select is(public.is_store_owner('b1000000-0000-4000-8000-00000000000a'), false, 'unknown user: not an owner');
-- store_members itself stays closed to clients
select throws_ok($$select count(*) from public.store_members$$, '42501', null, 'authenticated cannot read store_members directly');
select throws_ok($$insert into public.store_members (store_id, user_id, role) values ('b1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000006', 'owner')$$,
  '42501', null, 'authenticated cannot insert into store_members');
reset role;
-- a signed-in user with no JWT subject at all
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select is(public.is_store_member('b1000000-0000-4000-8000-00000000000a'), false, 'no auth.uid(): false');
reset role;
-- anon
set local role anon;
select throws_ok($$select public.is_store_member('b1000000-0000-4000-8000-00000000000a')$$, '42501', null, 'anon cannot execute is_store_member');
select throws_ok($$select public.is_store_owner('b1000000-0000-4000-8000-00000000000a')$$, '42501', null, 'anon cannot execute is_store_owner');
reset role;

select * from finish();
rollback;
