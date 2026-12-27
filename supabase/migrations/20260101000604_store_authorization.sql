-- M6C-1 step 4 "604": the authorization cutover. LOCAL ONLY until the Cloud rollout is approved.
-- Global is_active_seller()/is_owner() authorization becomes Store membership (helpers from 603). One transaction.
-- Depends on 602 (NOT NULL) and 603 (helpers). Keeps legacy_fill_store and settings.id: 605 drops them after the frontend
-- passes a Store everywhere. THE FRONTEND MUST DEPLOY TOGETHER WITH THIS MIGRATION (every RPC signature changes, direct
-- inserts name a store_id, upload paths are Store-prefixed).
--
-- Approved decisions: any ACTIVE member (Owner or Seller) may cancel orders, adjust stock and toggle active; the dashboard
-- shows an Owner the whole Store and a Seller only their own sales (enforced in the RPC); row-derived RPCs take an explicit
-- p_store_id and check the row belongs to it (a cross-Store id is NOT_FOUND, never revealed); clients may name store_id on
-- category / variant / settings inserts (RLS enforces membership, Owner for settings; store_id is immutable); orphaned
-- legacy product-image objects stay undeletable through the API; EXECUTE grants of the REPLACED RPCs are preserved
-- (postgres, authenticated, service_role: they had service_role from the inherited default privileges), price_cart keeps
-- postgres + service_role only, and the NEW functions here are authenticated-only (no service_role) on purpose: nothing
-- needs them from a privileged key and least privilege is the default for new objects.
set local lock_timeout = '10s';

do $m6c1c0$
begin
  if not exists (select 1 from pg_proc where proname = 'is_store_member' and pronamespace = 'public'::regnamespace)
     or exists (select 1 from pg_attribute where attrelid = 'public.orders'::regclass and attname = 'store_id' and not attnotnull) then
    raise exception 'PRECHECK: 602 and 603 must be applied first';
  end if;
  if exists (select 1 from public.settings where promptpay_qr_url is not null and promptpay_qr_url <> 'promptpay/test-qr.png') then
    raise exception 'PRECHECK: a settings row points at an unprefixed QR path other than the legacy test PNG; re-upload it under <store-id>/promptpay/ first';
  end if;
end $m6c1c0$;

-- =====================================================================================================================
-- A. Helpers that policies need but clients cannot compute themselves (store_members has no client grants)
-- =====================================================================================================================
-- Is p_user_id in any Store (active OR historical membership) shared with the caller's ACTIVE membership?
-- Lets a seller read the profiles of co-members and of former members who appear on orders / stock history.
create function public.shares_store_with(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select true
      from public.store_members me
      join public.profiles mp on mp.id = me.user_id
      join public.store_members them on them.store_id = me.store_id and them.user_id = p_user_id
     where me.user_id = auth.uid() and me.is_active and mp.is_active
     limit 1), false)
$$;

-- The caller's own active memberships (drives the store switcher). Never lists other users.
create function public.my_stores() returns table (store_id uuid, name text, role text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, m.role
    from public.store_members m
    join public.stores s on s.id = m.store_id
    join public.profiles p on p.id = m.user_id
   where m.user_id = auth.uid() and m.is_active and p.is_active
   order by s.name, s.id
$$;

-- =====================================================================================================================
-- =====================================================================================================================
-- B. RPCs: every signature takes p_store_id; the old ones are DROPPED so no unguarded overload can remain.
-- =====================================================================================================================
-- Explicit Store, not an active member (NULL, unknown or another Store alike): FORBIDDEN.
-- A row that does not exist OR belongs to another Store: NOT_FOUND (identical answer, nothing revealed).
drop function public.checkout(uuid, jsonb, text, bigint, bigint);
drop function public.preview_checkout(jsonb);
drop function public.price_cart(jsonb);
drop function public.create_product(jsonb, jsonb);
drop function public.dashboard_summary(date, date, uuid);
drop function public.cancel_order(uuid, text);
drop function public.adjust_stock(uuid, text, integer, text);
drop function public.set_product_active(uuid, boolean);
drop function public.set_variant_active(uuid, boolean);


create function public.price_cart(p_store_id uuid, p_items jsonb)
returns table (variant_id uuid, product_name text, variant_name text, sku text,
               unit_price_satang bigint, quantity integer, line_total_satang bigint,
               stock integer, problem text)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
begin
  if p_store_id is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e ->> 'quantity', '') !~ '^[1-9][0-9]{0,5}$'
       or coalesce(e ->> 'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'VALIDATION';
  end if;

  return query
  with req as (
    select (e ->> 'variant_id')::uuid as vid, sum((e ->> 'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_items) e group by 1
  )
  select r.vid, p.name, v.name, v.sku, v.price_satang, r.qty, v.price_satang * r.qty, v.stock,
         case when v.id is null then 'NOT_FOUND'
              when not v.is_active or not p.is_active then 'PRODUCT_INACTIVE'
              when v.stock < r.qty then 'OUT_OF_STOCK' end
  from req r
  left join public.product_variants v on v.id = r.vid and v.store_id = p_store_id   -- another Store's variant is NOT_FOUND
  left join public.products p on p.id = v.product_id and p.store_id = p_store_id
  order by r.vid;
end $$;

create function public.preview_checkout(p_store_id uuid, p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  return (
    select jsonb_build_object(
      'total_satang', coalesce(sum(line_total_satang), 0),
      'lines', coalesce(jsonb_agg(jsonb_build_object(
        'variant_id', variant_id, 'product_name', product_name, 'variant_name', variant_name,
        'sku', sku, 'unit_price_satang', unit_price_satang, 'quantity', quantity,
        'line_total_satang', line_total_satang, 'stock', stock, 'problem', problem)), '[]'::jsonb))
    from public.price_cart(p_store_id, p_items));
end $$;

create function public.checkout(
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

create function public.cancel_order(p_store_id uuid, p_order_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(p_reason), '');
  v_order public.orders;
  v_after integer;
  it record;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;

  -- check the row is in THIS Store without locking it, so a caller cannot even queue on another Store's order
  perform 1 from public.orders where id = p_order_id and store_id = p_store_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  select * into v_order from public.orders where id = p_order_id and store_id = p_store_id for update;
  if v_order.status <> 'completed' then raise exception 'ALREADY_CANCELLED'; end if;

  perform 1 from public.product_variants
   where store_id = p_store_id and id in (select variant_id from public.order_items where order_id = p_order_id)
   order by id for update;

  for it in select * from public.order_items where order_id = p_order_id order by variant_id loop
    update public.product_variants set stock = stock + it.quantity where id = it.variant_id and store_id = p_store_id
    returning stock into v_after;
    insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, order_item_id, reason, performed_by)
    values (p_store_id, it.variant_id, 'cancel_restore', it.quantity, v_after - it.quantity, v_after, it.id, v_reason, v_uid);
  end loop;

  update public.orders set status = 'cancelled', cancel_reason = v_reason, cancelled_by = v_uid, cancelled_at = now()
   where id = p_order_id and store_id = p_store_id;
  return jsonb_build_object('order_id', p_order_id, 'status', 'cancelled');
end $$;

create function public.adjust_stock(p_store_id uuid, p_variant_id uuid, p_mode text, p_quantity integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_before integer;
  v_after integer;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
  if p_mode not in ('add', 'remove', 'set') or p_quantity is null or p_quantity < 0
     or (p_mode <> 'set' and p_quantity = 0) then
    raise exception 'VALIDATION';
  end if;

  select stock into v_before from public.product_variants where id = p_variant_id and store_id = p_store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_after := case p_mode when 'add' then v_before + p_quantity
                         when 'remove' then v_before - p_quantity
                         else p_quantity end;
  if v_after < 0 then raise exception 'VALIDATION'; end if;

  update public.product_variants set stock = v_after where id = p_variant_id and store_id = p_store_id;
  insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, reason, performed_by)
  values (p_store_id, p_variant_id, 'adjust_' || p_mode, v_after - v_before, v_before, v_after, v_reason, auth.uid());
  return jsonb_build_object('variant_id', p_variant_id, 'stock', v_after);
end $$;

create function public.create_product(p_store_id uuid, p_product jsonb, p_variants jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_product_id uuid;
  v_variant_id uuid;
  v_stock integer;
  v_active boolean;
  v_any_active boolean := false;
  e jsonb;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_product) <> 'object' or nullif(btrim(p_product ->> 'name'), '') is null
     or p_variants is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) = 0 then
    raise exception 'VALIDATION';
  end if;

  -- a category of another Store fails the composite foreign key (products_store_category_fkey) -> VALIDATION below
  insert into public.products (store_id, category_id, name, description)
  values (p_store_id, nullif(p_product ->> 'category_id', '')::uuid, btrim(p_product ->> 'name'), p_product ->> 'description')
  returning id into v_product_id;

  for e in select * from jsonb_array_elements(p_variants) loop
    if jsonb_typeof(e) <> 'object'
       or nullif(btrim(e ->> 'name'), '') is null or nullif(btrim(e ->> 'sku'), '') is null
       or coalesce(e ->> 'price_satang', '') !~ '^[0-9]{1,15}$'
       or coalesce(e ->> 'stock', '0') !~ '^[0-9]{1,9}$'
       or (e ? 'is_active' and jsonb_typeof(e -> 'is_active') <> 'boolean') then
      raise exception 'VALIDATION';
    end if;
    v_stock := coalesce(e ->> 'stock', '0')::integer;
    v_active := coalesce((e ->> 'is_active')::boolean, true);
    v_any_active := v_any_active or v_active;

    insert into public.product_variants (store_id, product_id, name, sku, price_satang, stock, is_active)
    values (p_store_id, v_product_id, btrim(e ->> 'name'), btrim(e ->> 'sku'), (e ->> 'price_satang')::bigint, v_stock, v_active)
    returning id into v_variant_id;

    if v_stock > 0 then
      insert into public.stock_movements (store_id, variant_id, type, delta, stock_before, stock_after, reason, performed_by)
      values (p_store_id, v_variant_id, 'initial', v_stock, 0, v_stock, 'Initial stock', auth.uid());
    end if;
  end loop;

  if not v_any_active then raise exception 'VALIDATION'; end if;
  return jsonb_build_object('product_id', v_product_id);
exception
  when unique_violation then raise exception 'DUPLICATE_SKU';
  when invalid_text_representation or foreign_key_violation then raise exception 'VALIDATION';
end $$;

create function public.set_variant_active(p_store_id uuid, p_variant_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_product_id uuid;
  v_product_active boolean;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;

  select product_id into v_product_id from public.product_variants where id = p_variant_id and store_id = p_store_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  select is_active into v_product_active from public.products where id = v_product_id and store_id = p_store_id for update;
  perform 1 from public.product_variants where id = p_variant_id and store_id = p_store_id for update;

  if not p_active and v_product_active and not exists (
    select 1 from public.product_variants
     where store_id = p_store_id and product_id = v_product_id and id <> p_variant_id and is_active) then
    raise exception 'LAST_ACTIVE_VARIANT';
  end if;

  update public.product_variants set is_active = p_active where id = p_variant_id and store_id = p_store_id;
  return jsonb_build_object('variant_id', p_variant_id, 'is_active', p_active);
end $$;

create function public.set_product_active(p_store_id uuid, p_product_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;

  perform 1 from public.products where id = p_product_id and store_id = p_store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if p_active and not exists (
    select 1 from public.product_variants where store_id = p_store_id and product_id = p_product_id and is_active) then
    raise exception 'NO_ACTIVE_VARIANT';
  end if;

  update public.products set is_active = p_active where id = p_product_id and store_id = p_store_id;
  return jsonb_build_object('product_id', p_product_id, 'is_active', p_active);
end $$;

-- Owner: the whole Store (optionally filtered to one person). Seller: only their own sales; asking for anyone else is FORBIDDEN.
-- Low-stock is inventory, not sales, so every member sees it. Enforced here, not only in the UI.
create function public.dashboard_summary(p_store_id uuid, p_from date, p_to date, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Bangkok';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
  v_seller uuid := p_seller_id;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'VALIDATION'; end if;
  if not public.is_store_owner(p_store_id) then
    if p_seller_id is not null and p_seller_id <> auth.uid() then raise exception 'FORBIDDEN'; end if;
    v_seller := auth.uid();
  elsif p_seller_id is not null and not exists (
       select 1 from public.store_members where store_id = p_store_id and user_id = p_seller_id) then
    raise exception 'VALIDATION';   -- an Owner's seller filter must name someone who belongs (or belonged) to THIS Store
  end if;

  return jsonb_build_object(
    'revenue_satang', coalesce((select sum(total_satang) from public.orders
        where store_id = p_store_id and status = 'completed' and created_at >= v_from and created_at < v_to
          and (v_seller is null or seller_id = v_seller)), 0),
    'order_count', (select count(*) from public.orders
        where store_id = p_store_id and status = 'completed' and created_at >= v_from and created_at < v_to
          and (v_seller is null or seller_id = v_seller)),
    'units_sold', coalesce((select sum(i.quantity) from public.order_items i
        join public.orders o on o.id = i.order_id and o.store_id = i.store_id
        where o.store_id = p_store_id and o.status = 'completed' and o.created_at >= v_from and o.created_at < v_to
          and (v_seller is null or o.seller_id = v_seller)), 0),
    'cancelled_count', (select count(*) from public.orders
        where store_id = p_store_id and status = 'cancelled' and created_at >= v_from and created_at < v_to
          and (v_seller is null or seller_id = v_seller)),
    'cancelled_total_satang', coalesce((select sum(total_satang) from public.orders
        where store_id = p_store_id and status = 'cancelled' and created_at >= v_from and created_at < v_to
          and (v_seller is null or seller_id = v_seller)), 0),
    'by_seller', coalesce((select jsonb_agg(x) from (
        select o.seller_id, p.display_name, count(*) as order_count, sum(o.total_satang) as revenue_satang
        from public.orders o join public.profiles p on p.id = o.seller_id
        where o.store_id = p_store_id and o.status = 'completed' and o.created_at >= v_from and o.created_at < v_to
          and (v_seller is null or o.seller_id = v_seller)
        group by o.seller_id, p.display_name order by revenue_satang desc) x), '[]'::jsonb),
    'low_stock', coalesce((select jsonb_agg(y) from (
        select v.id as variant_id, pr.name as product_name, v.name as variant_name, v.sku, v.stock
        from public.product_variants v join public.products pr on pr.id = v.product_id
        where v.store_id = p_store_id and v.is_active and pr.is_active and v.stock <= 5 order by v.stock, v.sku limit 50) y), '[]'::jsonb));
end $$;

-- Privileges. This database's default privileges grant EXECUTE on every NEW function to anon, authenticated and service_role
-- directly (not only through PUBLIC), so every function created above is first revoked from all four.
--  * the nine REPLACED functions get back exactly the ACL their predecessors had: postgres + authenticated + service_role
--    (price_cart: postgres + service_role only, it is internal). service_role came from those inherited defaults; it bypasses
--    RLS anyway, and removing it from existing functions would be an unrequested behaviour change, so it is preserved, not widened.
--  * shares_store_with and my_stores are new: authenticated only.
revoke execute on function
  public.shares_store_with(uuid), public.my_stores(),
  public.price_cart(uuid, jsonb), public.preview_checkout(uuid, jsonb),
  public.checkout(uuid, uuid, jsonb, text, bigint, bigint), public.create_product(uuid, jsonb, jsonb),
  public.dashboard_summary(uuid, date, date, uuid), public.cancel_order(uuid, uuid, text),
  public.adjust_stock(uuid, uuid, text, integer, text), public.set_product_active(uuid, uuid, boolean),
  public.set_variant_active(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.shares_store_with(uuid), public.my_stores() to authenticated;
grant execute on function
  public.preview_checkout(uuid, jsonb), public.checkout(uuid, uuid, jsonb, text, bigint, bigint),
  public.create_product(uuid, jsonb, jsonb), public.dashboard_summary(uuid, date, date, uuid),
  public.cancel_order(uuid, uuid, text), public.adjust_stock(uuid, uuid, text, integer, text),
  public.set_product_active(uuid, uuid, boolean), public.set_variant_active(uuid, uuid, boolean)
  to authenticated, service_role;
grant execute on function public.price_cart(uuid, jsonb) to service_role;


-- =====================================================================================================================
-- C. Table policies and grants
-- =====================================================================================================================
-- Clients may now NAME a store_id on the two tables they still insert into directly; the policy only lets them name a
-- Store they belong to, and the composite foreign keys tie it to the parent. store_id is never updatable.
grant insert (store_id) on public.categories, public.product_variants to authenticated;
grant insert (store_id) on public.settings to authenticated;

drop policy "read" on public.categories;  drop policy ins on public.categories;  drop policy upd on public.categories;
create policy "read" on public.categories for select to authenticated using ((select public.is_store_member(store_id)));
create policy ins on public.categories for insert to authenticated with check ((select public.is_store_member(store_id)));
create policy upd on public.categories for update to authenticated
  using ((select public.is_store_member(store_id))) with check ((select public.is_store_member(store_id)));

drop policy "read" on public.products;  drop policy upd on public.products;
create policy "read" on public.products for select to authenticated using ((select public.is_store_member(store_id)));
create policy upd on public.products for update to authenticated
  using ((select public.is_store_member(store_id))) with check ((select public.is_store_member(store_id)));

drop policy "read" on public.product_variants;  drop policy ins on public.product_variants;  drop policy upd on public.product_variants;
create policy "read" on public.product_variants for select to authenticated using ((select public.is_store_member(store_id)));
create policy ins on public.product_variants for insert to authenticated with check ((select public.is_store_member(store_id)));
create policy upd on public.product_variants for update to authenticated
  using ((select public.is_store_member(store_id))) with check ((select public.is_store_member(store_id)));

drop policy "read" on public.orders;  drop policy "read" on public.order_items;  drop policy "read" on public.stock_movements;
create policy "read" on public.orders for select to authenticated using ((select public.is_store_member(store_id)));
create policy "read" on public.order_items for select to authenticated using ((select public.is_store_member(store_id)));
create policy "read" on public.stock_movements for select to authenticated using ((select public.is_store_member(store_id)));

drop policy "read" on public.settings;  drop policy ins_owner on public.settings;  drop policy upd_owner on public.settings;
create policy "read" on public.settings for select to authenticated using ((select public.is_store_member(store_id)));
create policy ins_owner on public.settings for insert to authenticated with check ((select public.is_store_owner(store_id)));
create policy upd_owner on public.settings for update to authenticated
  using ((select public.is_store_owner(store_id))) with check ((select public.is_store_owner(store_id)));

-- profiles: yourself, or someone who is / was in a Store you are an active member of. The global kill switch still applies.
drop policy read_all on public.profiles;
create policy read_co_members on public.profiles for select to authenticated
  using (public.is_active_seller() and (id = (select auth.uid()) or (select public.shares_store_with(id))));
-- update_own_name is unchanged (own row, active profile).

-- =====================================================================================================================
-- D. Path rules: new objects are Store-prefixed; legacy (unprefixed) paths stay valid for what already exists
-- =====================================================================================================================
alter table public.products drop constraint products_image_path_check,
  add constraint products_image_path_check check (image_path is null or image_path ~ (
    '^(' || store_id::text || '/)?products/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'));
alter table public.product_variants drop constraint product_variants_image_path_check,
  add constraint product_variants_image_path_check check (image_path is null or image_path ~ (
    '^(' || store_id::text || '/)?variants/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'));
alter table public.settings drop constraint settings_qr_path_check,
  add constraint settings_qr_path_check check (
    promptpay_qr_url is null
    or promptpay_qr_url ~ ('^' || store_id::text || '/promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$')
    -- shortcut: the one legacy value stays (the local test QR); drop it once an owner has replaced it
    or promptpay_qr_url = 'promptpay/test-qr.png');

-- =====================================================================================================================
-- E. Storage policies. A CASE guards every ::uuid cast so a malformed name can never raise.
-- =====================================================================================================================
drop policy product_images_insert on storage.objects;
drop policy product_images_read on storage.objects;
drop policy product_images_delete on storage.objects;
drop policy store_assets_read on storage.objects;
drop policy store_assets_insert on storage.objects;
drop policy store_assets_delete on storage.objects;

-- product-images INSERT: only the new Store-prefixed shape, the product/variant must exist IN that Store, caller a member.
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

-- product-images SELECT (the bucket stays public for plain URLs; this is the API listing): members of the owning Store.
-- Legacy unprefixed objects belong to the Store of the product / variant their path names.
create policy product_images_read on storage.objects for select to authenticated
  using (
    bucket_id = 'product-images'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(products|variants)/' then public.is_store_member(split_part(name, '/', 1)::uuid)
      when name ~ '^(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' then
        case split_part(name, '/', 1)
          when 'products' then exists (select 1 from public.products p where p.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member(p.store_id))
          else exists (select 1 from public.product_variants v where v.id = split_part(objects.name, '/', 2)::uuid and public.is_store_member(v.store_id))
        end
      else false
    end);

-- product-images DELETE: members of the owning Store, only objects nothing references (as before).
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
      else false   -- an orphaned legacy object whose product is gone: nobody may delete it through the API
    end);

-- store-assets (private): READ by members of the owning Store. The legacy QR belongs to the Store whose settings row names it.
create policy store_assets_read on storage.objects for select to authenticated
  using (
    bucket_id = 'store-assets'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/' then public.is_store_member(split_part(name, '/', 1)::uuid)
      when name = 'promptpay/test-qr.png' then exists (select 1 from public.settings s where s.promptpay_qr_url = objects.name and public.is_store_member(s.store_id))
      else false
    end);

-- INSERT: Owners of that Store only, new shape only. DELETE: Owners only, never the object a settings row points at;
-- the legacy PNG can never be deleted through the API (a deliberate rule: it is the only referenced legacy object).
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
-- there is still NO update policy on either bucket: objects are immutable.

-- =====================================================================================================================
-- F. store_id is immutable after insertion (clients also have no UPDATE grant on it; this closes definer code and admins too)
-- =====================================================================================================================
create function public.prevent_store_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'STORE_IMMUTABLE';
end $$;
revoke execute on function public.prevent_store_change() from public, anon, authenticated, service_role;

do $m6c1f$
declare v_t text;
begin
  foreach v_t in array array['categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'] loop
    execute format('create trigger store_immutable before update on public.%I for each row
                      when (old.store_id is distinct from new.store_id) execute function public.prevent_store_change()', v_t);
  end loop;
end $m6c1f$;

-- =====================================================================================================================
-- G. Post-conditions
-- =====================================================================================================================
do $m6c1g$
declare
  v_f regprocedure;
begin
  if exists (select 1 from pg_policies where schemaname in ('public', 'storage')
              and (coalesce(qual, '') ~ 'is_(active_seller|owner)\(\)' or coalesce(with_check, '') ~ 'is_(active_seller|owner)\(\)')
              and policyname not in ('update_own_name', 'read_co_members')) then
    raise exception 'POSTCHECK: a policy still uses the global helpers';
  end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('checkout', 'preview_checkout', 'price_cart', 'create_product', 'dashboard_summary',
                                'cancel_order', 'adjust_stock', 'set_product_active', 'set_variant_active')
              group by p.proname having count(*) > 1) then
    raise exception 'POSTCHECK: an old overload of a Store-aware RPC still exists';
  end if;
  -- every Store-aware RPC takes the Store first
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('checkout', 'preview_checkout', 'price_cart', 'create_product', 'dashboard_summary',
                                'cancel_order', 'adjust_stock', 'set_product_active', 'set_variant_active')
              and p.proargnames[1] <> 'p_store_id') then
    raise exception 'POSTCHECK: a Store-aware RPC does not take p_store_id first';
  end if;
  -- ACLs: PUBLIC and anon never; authenticated + service_role on the eight replaced RPCs, service_role only on price_cart,
  -- authenticated only on the two new helpers
  foreach v_f in array array[
      'public.preview_checkout(uuid, jsonb)'::regprocedure, 'public.checkout(uuid, uuid, jsonb, text, bigint, bigint)'::regprocedure,
      'public.create_product(uuid, jsonb, jsonb)'::regprocedure, 'public.dashboard_summary(uuid, date, date, uuid)'::regprocedure,
      'public.cancel_order(uuid, uuid, text)'::regprocedure, 'public.adjust_stock(uuid, uuid, text, integer, text)'::regprocedure,
      'public.set_product_active(uuid, uuid, boolean)'::regprocedure, 'public.set_variant_active(uuid, uuid, boolean)'::regprocedure] loop
    if not (has_function_privilege('authenticated', v_f, 'execute') and has_function_privilege('service_role', v_f, 'execute')) then
      raise exception 'POSTCHECK: % lost its preserved grants', v_f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.price_cart(uuid, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.price_cart(uuid, jsonb)', 'execute') then
    raise exception 'POSTCHECK: price_cart must be internal (service_role only)';
  end if;
  foreach v_f in array array['public.shares_store_with(uuid)'::regprocedure, 'public.my_stores()'::regprocedure] loop
    if not has_function_privilege('authenticated', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute') then
      raise exception 'POSTCHECK: % must be authenticated-only', v_f;
    end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and (has_function_privilege('anon', p.oid, 'execute')
                   or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))) then
    raise exception 'POSTCHECK: a public function is executable by PUBLIC or anon';
  end if;
  if (select count(*) from pg_trigger where tgname = 'store_immutable') <> 7 then
    raise exception 'POSTCHECK: store_immutable is not on all seven tables';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'UPDATE') <> 0 then
    raise exception 'POSTCHECK: a Storage UPDATE policy exists';
  end if;
  if (select count(*) from pg_trigger where tgname = 'legacy_fill_store' and tgenabled = 'O') <> 7 then
    raise exception 'POSTCHECK: legacy_fill_store must stay until 605';
  end if;
end $m6c1g$;
