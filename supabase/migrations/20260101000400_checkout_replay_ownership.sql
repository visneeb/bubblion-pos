-- M4 fix: checkout replay must be scoped to the authenticated seller.
--
-- Before: the three client_request_id lookups ignored seller_id, so seller B sending seller A's key got
-- A's order back as a successful replay (and B's client would clear its cart for a sale B never made).
-- Now: a key that belongs to another seller raises the generic VALIDATION error, which reveals nothing
-- about whether the key exists and returns no order data. Same-seller replay is unchanged.
-- The only changes against 20260101000100_rpcs.sql are the three `seller_id <> v_uid` guards below.
-- create or replace keeps owner, grants and search_path. No schema change.

create or replace function public.checkout(
  p_client_request_id uuid, p_items jsonb, p_payment_method text,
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
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if p_client_request_id is null or p_payment_method not in ('cash', 'promptpay_qr')
     or p_expected_total_satang is null or p_expected_total_satang < 0 then
    raise exception 'VALIDATION';
  end if;

  select * into v_order from public.orders where client_request_id = p_client_request_id;
  if found then
    if v_order.seller_id <> v_uid then raise exception 'VALIDATION'; end if;  -- another seller's key
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end if;

  perform 1 from public.price_cart(p_items);  -- validates shape before casting below
  perform 1 from public.product_variants
   where id in (select (e ->> 'variant_id')::uuid from jsonb_array_elements(p_items) e)
   order by id for update;

  -- a same-key request may have committed while we waited for the locks
  select * into v_order from public.orders where client_request_id = p_client_request_id;
  if found then
    if v_order.seller_id <> v_uid then raise exception 'VALIDATION'; end if;  -- another seller's key
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end if;

  select pc.problem into v_problem from public.price_cart(p_items) pc
   where pc.problem is not null order by pc.variant_id limit 1;
  if v_problem is not null then raise exception '%', v_problem; end if;

  select sum(pc.line_total_satang) into v_total from public.price_cart(p_items) pc;
  if v_total <> p_expected_total_satang then raise exception 'PRICE_CHANGED'; end if;

  if p_payment_method = 'cash' then
    if p_cash_received_satang is null or p_cash_received_satang < v_total then
      raise exception 'INSUFFICIENT_CASH';
    end if;
    v_cash := p_cash_received_satang;
    v_change := p_cash_received_satang - v_total;
  end if;

  begin
    insert into public.orders (seller_id, client_request_id, payment_method, subtotal_satang, total_satang,
                               cash_received_satang, change_given_satang)
    values (v_uid, p_client_request_id, p_payment_method, v_total, v_total, v_cash, v_change)
    returning id into v_order_id;
  exception when unique_violation then
    select * into v_order from public.orders where client_request_id = p_client_request_id;
    if v_order.seller_id <> v_uid then raise exception 'VALIDATION'; end if;  -- another seller's key
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
      'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', true);
  end;

  for r in select * from public.price_cart(p_items) order by variant_id loop
    insert into public.order_items (order_id, variant_id, product_name, variant_name, sku,
                                    unit_price_satang, quantity, line_total_satang)
    values (v_order_id, r.variant_id, r.product_name, r.variant_name, r.sku,
            r.unit_price_satang, r.quantity, r.line_total_satang)
    returning id into v_item_id;

    update public.product_variants set stock = stock - r.quantity where id = r.variant_id;

    insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, order_item_id, performed_by)
    values (r.variant_id, 'sale', -r.quantity, r.stock, r.stock - r.quantity, v_item_id, v_uid);
  end loop;

  select * into v_order from public.orders where id = v_order_id;
  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
    'total_satang', v_order.total_satang, 'change_given_satang', v_order.change_given_satang, 'replayed', false);
end $$;
