-- ROLLBACK for M6C-9 step 609 (20260101000609_attempt_registration_storage_archive.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. Restores the 608 triggers / discard function, the 604 checkout
-- and the 604 Storage write policies, and removes registration. Both tables are locked ACCESS EXCLUSIVE FIRST, so nothing can
-- register or discard between the safety check and the drops. REFUSES while any registration is still OPEN (no order, no
-- tombstone): that is an unresolved sale whose ownership proof would be erased; resolve or discard it first. Tombstones are kept
-- (only their foreign key to the registration is dropped). Registrations of finished sales / tombstoned keys are derivable
-- data and are dropped with the table. One transaction, no CASCADE.
-- MUST run as ONE transaction (psql -1 -v ON_ERROR_STOP=1 -f ...): the lock only protects the check if it is still held at the DROP.
-- Afterwards: npx supabase migration repair --status reverted 20260101000609
set local lock_timeout = '10s';
do $m6c9r$
begin
  if not exists (select 1 from pg_class where relname = 'checkout_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'ROLLBACK_REFUSED: 609 is not applied';
  end if;
end $m6c9r$;
lock table public.checkout_attempts, public.discarded_attempts in access exclusive mode;
do $m6c9r2$
begin
  if exists (select 1 from public.checkout_attempts a
              where not exists (select 1 from public.orders o where o.client_request_id = a.client_request_id)
                and not exists (select 1 from public.discarded_attempts d where d.client_request_id = a.client_request_id)) then
    raise exception 'ROLLBACK_REFUSED: open registered attempts exist (unresolved sales); resolve or discard them first';
  end if;
end $m6c9r2$;

alter table public.discarded_attempts drop constraint discarded_attempts_registered_fk;

create or replace function public.orders_refuse_discarded() returns trigger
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
create or replace function public.discard_refuse_completed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.attempt_lock(new.client_request_id);
  if exists (select 1 from public.orders where client_request_id = new.client_request_id) then
    raise exception 'ATTEMPT_COMPLETED';
  end if;
  return new;
end $$;

create or replace function public.discard_checkout_attempt(p_store_id uuid, p_key uuid) returns jsonb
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

  select * into v_order from public.orders where client_request_id = p_client_request_id;
  if found then
    -- another seller's key, or this seller's key used for a different Store: generic VALIDATION, no data returned
    if v_order.seller_id <> v_uid or v_order.store_id <> p_store_id then raise exception 'VALIDATION'; end if;
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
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

drop policy product_images_insert on storage.objects;
drop policy product_images_delete on storage.objects;
drop policy store_assets_insert on storage.objects;
drop policy store_assets_delete on storage.objects;
create policy product_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
      then public.is_store_member(split_part(name, '/', 1)::uuid)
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
        then public.is_store_member(split_part(name, '/', 1)::uuid)
      when name ~ '^(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$' then
        case split_part(name, '/', 1)
          when 'products' then exists (select 1 from public.products p where p.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member(p.store_id))
          else exists (select 1 from public.product_variants v where v.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member(v.store_id))
        end
      else false
    end);
create policy store_assets_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-assets'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
        then public.is_store_owner(split_part(name, '/', 1)::uuid)
      else false
    end);
create policy store_assets_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'store-assets'
    and not exists (select 1 from public.settings s where s.promptpay_qr_url = objects.name)
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
        then public.is_store_owner(split_part(name, '/', 1)::uuid)
      else false
    end);

drop function public.is_store_member_writable(uuid);
drop function public.is_store_owner_writable(uuid);
drop function public.begin_checkout_attempt(uuid, uuid);
drop table public.checkout_attempts;
drop function public.require_read_committed();

do $m6c9s$
begin
  if exists (select 1 from pg_class where relname = 'checkout_attempts')
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('begin_checkout_attempt', 'require_read_committed', 'is_store_member_writable', 'is_store_owner_writable'))
     or exists (select 1 from pg_policies where schemaname = 'storage' and coalesce(qual, '') || coalesce(with_check, '') like '%_writable%') then
    raise exception 'POSTCHECK: rollback incomplete';
  end if;
end $m6c9s$;
