-- M6C-7 step 608: a server-side, permanent DISCARD of an unresolved sale, serialized against checkout.
-- LOCAL ONLY until the Cloud rollout is approved. Needs 604-607.
--
-- Server-side attempt lifecycle for one idempotency key (client_request_id; globally unique, never in two Stores):
--   none       no order, no tombstone (also: every failed / rolled-back checkout - nothing is persisted for failures, so a
--              retry with the SAME key is always allowed)
--   processing a checkout transaction that has not committed yet. It is not a stored state: it is the advisory lock the
--              orders trigger below holds until commit, which is what serializes it against a discard
--   completed  an orders row with that key exists (idempotent replay returns it; stock deducted once). Orders that
--              existed before this migration are already "completed": no backfill, nothing to map
--   discarded  a row in discarded_attempts. PERMANENT: an order with that key can never be created afterwards
-- Exactly one of completed / discarded can ever exist for a key. Both BEFORE INSERT triggers first take
-- pg_advisory_xact_lock(hash of the key), then look at the other table, so a checkout and a discard of the same key
-- queue behind each other (held until commit/rollback) and the second sees the first's committed result. No timers,
-- no client state. A discard waits at most 3s for an in-flight checkout, then answers ATTEMPT_BUSY (retryable).
-- discard_checkout_attempt(p_store_id, p_key): active member of the Store, and only for THEIR OWN key. Never creates an
-- order, never touches stock, never deletes anything. Results (jsonb): {status:'discarded'} (also when already discarded),
-- {status:'completed', order_id, order_no, total_satang} (the sale exists: it cannot be discarded). Errors: FORBIDDEN
-- (not a member: a revoked member cannot discard), VALIDATION (the key belongs to another seller or another Store: generic),
-- ATTEMPT_BUSY. An Owner has no extra power here. Allowed on an archived Store (it writes no business data).
-- A checkout of a discarded key fails with ATTEMPT_DISCARDED (VALIDATION when the tombstone is someone else's).
-- shortcut: a validation error (e.g. OUT_OF_STOCK) can still be reported before ATTEMPT_DISCARDED (the trigger fires at
-- the order insert); the order is refused either way. Tombstones are never purged.
set local lock_timeout = '10s';

do $m6c7a$
begin
  if not exists (select 1 from pg_trigger where tgname = 'require_store_active') then
    raise exception 'PRECHECK: 607 must be applied first';
  end if;
  if exists (select 1 from pg_class where relname = 'discarded_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'PRECHECK: 608 is already applied';
  end if;
end $m6c7a$;

create table public.discarded_attempts (
  client_request_id uuid primary key,
  store_id          uuid not null references public.stores (id) on delete restrict,
  seller_id         uuid not null references public.profiles (id) on delete restrict,
  discarded_at      timestamptz not null default now()
);
comment on table public.discarded_attempts is
  'Permanent tombstones: an unresolved sale its seller discarded. An order with this key can never be created (trigger).';
alter table public.discarded_attempts enable row level security;   -- no policy, no grant: only the definer RPC below touches it
revoke all on public.discarded_attempts from public, anon, authenticated, service_role;

create function public.attempt_lock(p_key uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('checkout_attempt:' || p_key::text, 0))
$$;
revoke execute on function public.attempt_lock(uuid) from public, anon, authenticated, service_role;

-- orders BEFORE INSERT: take the key's lock, refuse a discarded key
create function public.orders_refuse_discarded() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t public.discarded_attempts;
begin
  perform public.attempt_lock(new.client_request_id);
  select * into t from public.discarded_attempts where client_request_id = new.client_request_id;
  if found then
    if t.store_id = new.store_id and t.seller_id = new.seller_id then raise exception 'ATTEMPT_DISCARDED'; end if;
    raise exception 'VALIDATION';
  end if;
  return new;
end $$;
revoke execute on function public.orders_refuse_discarded() from public, anon, authenticated, service_role;
create trigger refuse_discarded before insert on public.orders
  for each row execute function public.orders_refuse_discarded();

-- discarded_attempts BEFORE INSERT: take the same lock, refuse a key that already has an order
create function public.discard_refuse_completed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.attempt_lock(new.client_request_id);
  if exists (select 1 from public.orders where client_request_id = new.client_request_id) then
    raise exception 'ATTEMPT_COMPLETED';
  end if;
  return new;
end $$;
revoke execute on function public.discard_refuse_completed() from public, anon, authenticated, service_role;
create trigger refuse_completed before insert on public.discarded_attempts
  for each row execute function public.discard_refuse_completed();

-- tombstones are immutable
create function public.discarded_attempts_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'ATTEMPT_IMMUTABLE';
end $$;
revoke execute on function public.discarded_attempts_immutable() from public, anon, authenticated, service_role;
create trigger immutable before update or delete on public.discarded_attempts
  for each row execute function public.discarded_attempts_immutable();

create function public.discard_checkout_attempt(p_store_id uuid, p_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_t public.discarded_attempts;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_key is null then raise exception 'VALIDATION'; end if;
  set local lock_timeout = '3s';   -- wait for an in-flight checkout of this key, but never hang

  for i in 1..2 loop
    select * into v_order from public.orders where client_request_id = p_key;
    if found then
      if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
      return jsonb_build_object('status', 'completed', 'order_id', v_order.id, 'order_no', v_order.order_no,
                                'total_satang', v_order.total_satang);
    end if;
    select * into v_t from public.discarded_attempts where client_request_id = p_key;
    if found then
      if v_t.seller_id <> v_uid or v_t.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
      return jsonb_build_object('status', 'discarded');
    end if;
    begin
      insert into public.discarded_attempts (client_request_id, store_id, seller_id) values (p_key, p_store_id, v_uid);
      return jsonb_build_object('status', 'discarded');
    exception
      when lock_not_available then raise exception 'ATTEMPT_BUSY';
      when unique_violation then null;                       -- another discard of this key won: loop and read it
      when raise_exception then
        if sqlerrm <> 'ATTEMPT_COMPLETED' then raise; end if; -- a checkout committed first: loop and return its order
    end;
  end loop;
  raise exception 'ATTEMPT_BUSY';
end $$;
revoke execute on function public.discard_checkout_attempt(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.discard_checkout_attempt(uuid, uuid) to authenticated;

do $m6c7b$
declare
  v_f regprocedure := 'public.discard_checkout_attempt(uuid, uuid)'::regprocedure;
  v_g regprocedure;
begin
  if not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = v_f) then
    raise exception 'POSTCHECK: discard_checkout_attempt must be SECURITY DEFINER with an empty search_path';
  end if;
  if has_function_privilege('anon', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute')
     or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE')
     or not has_function_privilege('authenticated', v_f, 'execute') then
    raise exception 'POSTCHECK: discard_checkout_attempt must be executable by authenticated only';
  end if;
  foreach v_g in array array['public.attempt_lock(uuid)'::regprocedure, 'public.orders_refuse_discarded()'::regprocedure,
                             'public.discard_refuse_completed()'::regprocedure, 'public.discarded_attempts_immutable()'::regprocedure] loop
    if has_function_privilege('authenticated', v_g, 'execute') or has_function_privilege('anon', v_g, 'execute')
       or has_function_privilege('service_role', v_g, 'execute') then
      raise exception 'POSTCHECK: % must not be callable by clients', v_g;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.discarded_attempts', 'select')
     or has_table_privilege('authenticated', 'public.discarded_attempts', 'insert')
     or has_table_privilege('anon', 'public.discarded_attempts', 'select') then
    raise exception 'POSTCHECK: clients must have no grant on discarded_attempts';
  end if;
  if (select count(*) from pg_trigger where tgname in ('refuse_discarded', 'refuse_completed', 'immutable')
        and tgrelid in ('public.orders'::regclass, 'public.discarded_attempts'::regclass)) <> 3 then
    raise exception 'POSTCHECK: the serialization triggers are missing';
  end if;
end $m6c7b$;
