-- M6C-9 step 609: attempts must be REGISTERED before checkout; Storage writes respect the archive flag; READ COMMITTED guard.
-- LOCAL ONLY until the Cloud rollout is approved. Needs 604-608.
--
-- (1) P2-2 (arbitrary tombstones). In 608 any active member could tombstone ANY uuid, so a member who learned another
--     seller's unsent key could make that seller's checkout fail for good. Now the server learns the key BEFORE checkout:
--       begin_checkout_attempt(p_store_id, p_key)  registers the key for the caller + Store (checkout_attempts, first come
--                                                  first served, idempotent for the same seller + Store; any other seller or
--                                                  Store gets VALIDATION). Commits on its own, before checkout is sent.
--       checkout                                   refuses an unregistered key (ATTEMPT_UNREGISTERED) and an already
--                                                  discarded one (ATTEMPT_DISCARDED) BEFORE it locks anything; an existing
--                                                  order is still replayed first, so legacy orders need no registration.
--       discard_checkout_attempt                   works only for a key the caller registered (else ATTEMPT_UNREGISTERED);
--                                                  a foreign key stays VALIDATION. A tombstone has a composite FOREIGN KEY to the
--                                                  registration (key, Store, seller), so no tombstone can exist for an
--                                                  unregistered key or for another seller/Store, whatever code inserts it.
--     Serialization is unchanged (608): the per-key advisory lock taken by both BEFORE INSERT triggers.
--     Limits (decided by the owner): at most 20 OPEN registrations per seller (no order, no tombstone yet), counted under a
--     per-seller advisory lock; an open registration older than 7 days is purged lazily by that seller's next registration
--     (a purged key can never complete: checkout refuses it). A key registered for a failed sale stays open until the client
--     discards it (best effort) or it is purged. Registering on an archived Store is refused (STORE_ARCHIVED); discarding is not.
--     Registration writes no business data and takes no stock or variant lock.
--     Existing 608 tombstones (none exist outside disposable databases) are backfilled as registrations.
-- (2) P2-1. Storage INSERT / DELETE policies of both buckets now also require the Store to be ACTIVE
--     (is_store_member_writable / is_store_owner_writable). Read policies, path rules, the product / variant existence
--     checks, "no deleting referenced objects" and "no UPDATE policy" are unchanged.
-- (3) P3-2. The conflict checks rely on READ COMMITTED (every query inside a volatile function takes a fresh snapshot, so
--     after waiting for the key lock it sees the winner's commit). require_read_committed() raises ISOLATION_UNSUPPORTED
--     under REPEATABLE READ / SERIALIZABLE; it runs in begin, discard, checkout and both triggers, before any write.
-- shortcut: the open-registration cap (20) and the 7-day purge are literals in begin_checkout_attempt; make them settings if they change.
set local lock_timeout = '10s';

do $m6c9a$
begin
  if not exists (select 1 from pg_class where relname = 'discarded_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'PRECHECK: 608 must be applied first';
  end if;
  if exists (select 1 from pg_class where relname = 'checkout_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'PRECHECK: 609 is already applied';
  end if;
end $m6c9a$;

create function public.require_read_committed() returns void
language plpgsql set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'ISOLATION_UNSUPPORTED'; end if;
end $$;
revoke execute on function public.require_read_committed() from public, anon, authenticated, service_role;

create table public.checkout_attempts (
  client_request_id uuid primary key,
  store_id          uuid not null references public.stores (id) on delete restrict,
  seller_id         uuid not null references public.profiles (id) on delete restrict,
  registered_at     timestamptz not null default now(),
  unique (client_request_id, store_id, seller_id)
);
comment on table public.checkout_attempts is
  'A seller''s registered checkout key (registered before checkout is sent). Only registered keys can be checked out or discarded.';
create index checkout_attempts_seller_idx on public.checkout_attempts (seller_id, registered_at);
alter table public.checkout_attempts enable row level security;   -- no policy, no grant: only the definer functions touch it
revoke all on public.checkout_attempts from public, anon, authenticated, service_role;

insert into public.checkout_attempts (client_request_id, store_id, seller_id, registered_at)
  select client_request_id, store_id, seller_id, discarded_at from public.discarded_attempts;
alter table public.discarded_attempts
  add constraint discarded_attempts_registered_fk foreign key (client_request_id, store_id, seller_id)
  references public.checkout_attempts (client_request_id, store_id, seller_id) on delete restrict;

-- triggers: same lock, same checks as 608, plus the isolation guard
create or replace function public.orders_refuse_discarded() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t public.discarded_attempts;
begin
  perform public.require_read_committed();
  perform public.attempt_lock(new.client_request_id);
  select * into t from public.discarded_attempts where client_request_id = new.client_request_id;
  if found then
    if t.store_id = new.store_id and t.seller_id = new.seller_id then raise exception 'ATTEMPT_DISCARDED'; end if;
    raise exception 'VALIDATION';
  end if;
  return new;
end $$;

create or replace function public.discard_refuse_completed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_read_committed();
  perform public.attempt_lock(new.client_request_id);
  if exists (select 1 from public.orders where client_request_id = new.client_request_id) then
    raise exception 'ATTEMPT_COMPLETED';
  end if;
  return new;
end $$;

create function public.begin_checkout_attempt(p_store_id uuid, p_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_t public.discarded_attempts;
  v_a public.checkout_attempts;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_key is null then raise exception 'VALIDATION'; end if;
  perform public.require_read_committed();
  set local lock_timeout = '3s';
  begin
    perform public.attempt_lock(p_key);
  exception when lock_not_available then raise exception 'ATTEMPT_BUSY';
  end;

  select * into v_order from public.orders where client_request_id = p_key;
  if found then
    if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('status', 'completed', 'order_id', v_order.id, 'order_no', v_order.order_no);
  end if;
  select * into v_t from public.discarded_attempts where client_request_id = p_key;
  if found then
    if v_t.seller_id <> v_uid or v_t.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    raise exception 'ATTEMPT_DISCARDED';
  end if;
  select * into v_a from public.checkout_attempts where client_request_id = p_key;
  if found then
    if v_a.seller_id <> v_uid or v_a.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('status', 'registered');
  end if;

  -- a NEW registration
  if not coalesce((select is_active from public.stores where id = p_store_id), false) then raise exception 'STORE_ARCHIVED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('attempt_cap:' || v_uid::text, 0));
  begin
    delete from public.checkout_attempts a
     where a.seller_id = v_uid and a.registered_at < now() - interval '7 days'
       and not exists (select 1 from public.orders o where o.client_request_id = a.client_request_id)
       and not exists (select 1 from public.discarded_attempts d where d.client_request_id = a.client_request_id);
  exception when foreign_key_violation then null;   -- a discard of an old key committed meanwhile: keep it
  end;
  if (select count(*) from public.checkout_attempts a
       where a.seller_id = v_uid
         and not exists (select 1 from public.orders o where o.client_request_id = a.client_request_id)
         and not exists (select 1 from public.discarded_attempts d where d.client_request_id = a.client_request_id)) >= 20 then
    raise exception 'ATTEMPT_LIMIT';
  end if;
  insert into public.checkout_attempts (client_request_id, store_id, seller_id) values (p_key, p_store_id, v_uid);
  return jsonb_build_object('status', 'registered');
end $$;
revoke execute on function public.begin_checkout_attempt(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.begin_checkout_attempt(uuid, uuid) to authenticated;

create or replace function public.discard_checkout_attempt(p_store_id uuid, p_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_t public.discarded_attempts;
  v_a public.checkout_attempts;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_key is null then raise exception 'VALIDATION'; end if;
  perform public.require_read_committed();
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
    select * into v_a from public.checkout_attempts where client_request_id = p_key;
    if not found then raise exception 'ATTEMPT_UNREGISTERED'; end if;   -- never registered by anyone (or purged): nothing to discard
    if v_a.seller_id <> v_uid or v_a.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    begin
      insert into public.discarded_attempts (client_request_id, store_id, seller_id) values (p_key, p_store_id, v_uid);
      return jsonb_build_object('status', 'discarded');
    exception
      when lock_not_available then raise exception 'ATTEMPT_BUSY';
      when unique_violation then null;                       -- another discard of this key won: loop and read it
      when foreign_key_violation then raise exception 'ATTEMPT_UNREGISTERED';   -- purged between the read and the insert
      when raise_exception then
        if sqlerrm <> 'ATTEMPT_COMPLETED' then raise; end if; -- a checkout committed first: loop and return its order
    end;
  end loop;
  raise exception 'ATTEMPT_BUSY';
end $$;

-- checkout: 604 body + the isolation guard, the registration check and an early tombstone check (all before any lock or write)
create or replace function public.checkout(
  p_store_id uuid, p_client_request_id uuid, p_items jsonb, p_payment_method text,
  p_cash_received_satang bigint, p_expected_total_satang bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_total bigint;
  v_problem text;
  v_order_id uuid;
  v_item_id uuid;
  v_cash bigint;
  v_change bigint;
  r record;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_client_request_id is null or p_payment_method not in ('cash', 'promptpay_qr')
     or p_expected_total_satang is null or p_expected_total_satang < 0 then
    raise exception 'VALIDATION';
  end if;
  perform public.require_read_committed();

  select * into v_order from public.orders where client_request_id = p_client_request_id;
  if found then
    -- another seller's key, or this seller's key used for a different Store: generic VALIDATION, no data returned
    if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end if;

  -- no order yet: the key must have been registered by THIS seller for THIS Store (else nothing is locked or written)
  if not exists (select 1 from public.checkout_attempts a
                  where a.client_request_id = p_client_request_id and a.store_id = p_store_id and a.seller_id = v_uid) then
    raise exception 'ATTEMPT_UNREGISTERED';
  end if;
  -- early (unserialized) refusal of a discarded key; the authoritative, serialized check is the orders trigger
  if exists (select 1 from public.discarded_attempts d where d.client_request_id = p_client_request_id) then
    raise exception 'ATTEMPT_DISCARDED';
  end if;

  perform 1 from public.price_cart(p_store_id, p_items);  -- validates shape before casting below
  perform 1 from public.product_variants
   where store_id = p_store_id and id in (select (e ->> 'variant_id')::uuid from jsonb_array_elements(p_items) e)
   order by id for update;

  -- a same-key request may have committed while we waited for the locks
  select * into v_order from public.orders where client_request_id = p_client_request_id;
  if found then
    if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end if;

  select pc.problem into v_problem from public.price_cart(p_store_id, p_items) pc
   where pc.problem is not null order by pc.variant_id limit 1;
  if v_problem is not null then raise exception '%', v_problem; end if;

  select sum(pc.line_total_satang) into v_total from public.price_cart(p_store_id, p_items) pc;
  if v_total <> p_expected_total_satang then raise exception 'PRICE_CHANGED'; end if;

  if p_payment_method = 'cash' then
    if p_cash_received_satang is null or p_cash_received_satang < v_total then
      raise exception 'INSUFFICIENT_CASH';
    end if;
    v_cash := p_cash_received_satang;
    v_change := p_cash_received_satang - v_total;
  end if;

  begin
    insert into public.orders (store_id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang,
                               cash_received_satang, change_given_satang)
    values (p_store_id, v_uid, p_client_request_id, p_payment_method, v_total, v_total, v_cash, v_change)
    returning id into v_order_id;
  exception when unique_violation then
    select * into v_order from public.orders where client_request_id = p_client_request_id;
    if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end;

  for r in select * from public.price_cart(p_store_id, p_items) order by variant_id loop
    insert into public.order_items (store_id, order_id, variant_id, product_name, variant_name, sku,
                                    unit_price_satang, quantity, line_total_satang)
    values (p_store_id, v_order_id, r.variant_id, r.product_name, r.variant_name, r.sku,
            r.unit_price_satang, r.quantity, r.line_total_satang)
    returning id into v_item_id;

    update public.product_variants set stock = stock - r.quantity where id = r.variant_id and store_id = p_store_id;

    insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, order_item_id, performed_by)
    values (p_store_id, r.variant_id, 'sale', -r.quantity, r.stock, r.stock - r.quantity, v_item_id, v_uid);
  end loop;

  select * into v_order from public.orders where id = v_order_id;
  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
    'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', false);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Storage: writes need an ACTIVE Store. These helpers are the 603 helpers plus the archive flag; only authenticated may call them.
-- ---------------------------------------------------------------------------------------------------------------------
create function public.is_store_member_writable(p_store_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_store_member(p_store_id) and coalesce((select s.is_active from public.stores s where s.id = p_store_id), false)
$$;
create function public.is_store_owner_writable(p_store_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_store_owner(p_store_id) and coalesce((select s.is_active from public.stores s where s.id = p_store_id), false)
$$;
revoke execute on function public.is_store_member_writable(uuid), public.is_store_owner_writable(uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_store_member_writable(uuid), public.is_store_owner_writable(uuid) to authenticated;

drop policy product_images_insert on storage.objects;
drop policy product_images_delete on storage.objects;
drop policy store_assets_insert on storage.objects;
drop policy store_assets_delete on storage.objects;

create policy product_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
      then public.is_store_member_writable(split_part(name, '/', 1)::uuid)
           and case split_part(name, '/', 2)
             when 'products' then exists (select 1 from public.products p
               where p.id = split_part(objects.name, '/', 3)::uuid and p.store_id = split_part(objects.name, '/', 1)::uuid)
             else exists (select 1 from public.product_variants v
               where v.id = split_part(objects.name, '/', 3)::uuid and v.store_id = split_part(objects.name, '/', 1)::uuid)
           end
      else false
    end);

create policy product_images_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and not exists (select 1 from public.products p where p.image_path = objects.name)
    and not exists (select 1 from public.product_variants v where v.image_path = objects.name)
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
        then public.is_store_member_writable(split_part(name, '/', 1)::uuid)
      when name ~ '^(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$' then
        case split_part(name, '/', 1)
          when 'products' then exists (select 1 from public.products p where p.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member_writable(p.store_id))
          else exists (select 1 from public.product_variants v where v.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member_writable(v.store_id))
        end
      else false   -- an orphaned legacy object whose product is gone: nobody may delete it through the API
    end);

create policy store_assets_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-assets'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
        then public.is_store_owner_writable(split_part(name, '/', 1)::uuid)
      else false
    end);
create policy store_assets_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'store-assets'
    and not exists (select 1 from public.settings s where s.promptpay_qr_url = objects.name)
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
        then public.is_store_owner_writable(split_part(name, '/', 1)::uuid)
      else false
    end);

do $m6c9b$
declare
  v_f regprocedure;
begin
  foreach v_f in array array['public.begin_checkout_attempt(uuid, uuid)'::regprocedure,
                             'public.is_store_member_writable(uuid)'::regprocedure,
                             'public.is_store_owner_writable(uuid)'::regprocedure] loop
    if not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = v_f) then
      raise exception 'POSTCHECK: % must be SECURITY DEFINER with an empty search_path', v_f;
    end if;
    if has_function_privilege('anon', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE')
       or not has_function_privilege('authenticated', v_f, 'execute') then
      raise exception 'POSTCHECK: % must be executable by authenticated only', v_f;
    end if;
  end loop;
  foreach v_f in array array['public.discard_checkout_attempt(uuid, uuid)'::regprocedure,
                             'public.checkout(uuid, uuid, jsonb, text, bigint, bigint)'::regprocedure] loop
    if has_function_privilege('anon', v_f, 'execute') or not has_function_privilege('authenticated', v_f, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'POSTCHECK: % lost its ACL', v_f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.require_read_committed()', 'execute')
     or has_function_privilege('anon', 'public.require_read_committed()', 'execute') then
    raise exception 'POSTCHECK: require_read_committed must not be callable by clients';
  end if;
  if has_table_privilege('authenticated', 'public.checkout_attempts', 'select')
     or has_table_privilege('authenticated', 'public.checkout_attempts', 'insert')
     or has_table_privilege('anon', 'public.checkout_attempts', 'select') then
    raise exception 'POSTCHECK: clients must have no grant on checkout_attempts';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
        and policyname in ('product_images_insert', 'product_images_delete', 'store_assets_insert', 'store_assets_delete')
        and coalesce(qual, '') || coalesce(with_check, '') ~ 'is_store_(member|owner)_writable') <> 4 then
    raise exception 'POSTCHECK: a Storage write policy does not check the archive flag';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'UPDATE') <> 0 then
    raise exception 'POSTCHECK: a Storage UPDATE policy exists';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'discarded_attempts_registered_fk') then
    raise exception 'POSTCHECK: the tombstone registration FK is missing';
  end if;
end $m6c9b$;
