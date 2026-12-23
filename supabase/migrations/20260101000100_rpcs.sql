-- M1b: RPCs. Errors use stable codes as the message (client maps them):
-- FORBIDDEN, VALIDATION, NOT_FOUND, OUT_OF_STOCK, PRICE_CHANGED, PRODUCT_INACTIVE,
-- ALREADY_CANCELLED, INSUFFICIENT_CASH, REASON_REQUIRED, DUPLICATE_SKU.

-- Internal: price a cart from database prices. Not callable by clients.
create function public.price_cart(p_items jsonb)
returns table (variant_id uuid, product_name text, variant_name text, sku text,
               unit_price_satang bigint, quantity integer, line_total_satang bigint,
               stock integer, problem text)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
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
  left join public.product_variants v on v.id = r.vid
  left join public.products p on p.id = v.product_id
  order by r.vid;
end $$;
revoke execute on function public.price_cart(jsonb) from public, anon, authenticated;

create function public.preview_checkout(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  return (
    select jsonb_build_object(
      'total_satang', coalesce(sum(line_total_satang), 0),
      'lines', coalesce(jsonb_agg(jsonb_build_object(
        'variant_id', variant_id, 'product_name', product_name, 'variant_name', variant_name,
        'sku', sku, 'unit_price_satang', unit_price_satang, 'quantity', quantity,
        'line_total_satang', line_total_satang, 'stock', stock, 'problem', problem)), '[]'::jsonb))
    from public.price_cart(p_items));
end $$;

create function public.checkout(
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

create function public.cancel_order(p_order_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(p_reason), '');
  v_order public.orders;
  v_after integer;
  it record;
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_order.status <> 'completed' then raise exception 'ALREADY_CANCELLED'; end if;

  perform 1 from public.product_variants
   where id in (select variant_id from public.order_items where order_id = p_order_id)
   order by id for update;

  for it in select * from public.order_items where order_id = p_order_id order by variant_id loop
    update public.product_variants set stock = stock + it.quantity where id = it.variant_id
    returning stock into v_after;
    insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, order_item_id, reason, performed_by)
    values (it.variant_id, 'cancel_restore', it.quantity, v_after - it.quantity, v_after, it.id, v_reason, v_uid);
  end loop;

  update public.orders set status = 'cancelled', cancel_reason = v_reason, cancelled_by = v_uid, cancelled_at = now()
   where id = p_order_id;
  return jsonb_build_object('order_id', p_order_id, 'status', 'cancelled');
end $$;

create function public.adjust_stock(p_variant_id uuid, p_mode text, p_quantity integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_before integer;
  v_after integer;
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
  if p_mode not in ('add', 'remove', 'set') or p_quantity is null or p_quantity < 0
     or (p_mode <> 'set' and p_quantity = 0) then
    raise exception 'VALIDATION';
  end if;

  select stock into v_before from public.product_variants where id = p_variant_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_after := case p_mode when 'add' then v_before + p_quantity
                         when 'remove' then v_before - p_quantity
                         else p_quantity end;
  if v_after < 0 then raise exception 'VALIDATION'; end if;

  update public.product_variants set stock = v_after where id = p_variant_id;
  insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, reason, performed_by)
  values (p_variant_id, 'adjust_' || p_mode, v_after - v_before, v_before, v_after, v_reason, auth.uid());
  return jsonb_build_object('variant_id', p_variant_id, 'stock', v_after);
end $$;

-- p_product: {name, description?, category_id?}; p_variants: [{name, sku, price_satang, stock}]
create function public.create_product(p_product jsonb, p_variants jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_product_id uuid;
  v_variant_id uuid;
  v_stock integer;
  e jsonb;
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_product) <> 'object' or nullif(btrim(p_product ->> 'name'), '') is null
     or p_variants is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) = 0 then
    raise exception 'VALIDATION';
  end if;

  insert into public.products (category_id, name, description)
  values (nullif(p_product ->> 'category_id', '')::uuid, btrim(p_product ->> 'name'), p_product ->> 'description')
  returning id into v_product_id;

  for e in select * from jsonb_array_elements(p_variants) loop
    if jsonb_typeof(e) <> 'object'
       or nullif(btrim(e ->> 'name'), '') is null or nullif(btrim(e ->> 'sku'), '') is null
       or coalesce(e ->> 'price_satang', '') !~ '^[0-9]{1,15}$'
       or coalesce(e ->> 'stock', '0') !~ '^[0-9]{1,9}$' then
      raise exception 'VALIDATION';
    end if;
    v_stock := coalesce(e ->> 'stock', '0')::integer;

    insert into public.product_variants (product_id, name, sku, price_satang, stock)
    values (v_product_id, btrim(e ->> 'name'), btrim(e ->> 'sku'), (e ->> 'price_satang')::bigint, v_stock)
    returning id into v_variant_id;

    if v_stock > 0 then
      insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, reason, performed_by)
      values (v_variant_id, 'initial', v_stock, 0, v_stock, 'Initial stock', auth.uid());
    end if;
  end loop;
  return jsonb_build_object('product_id', v_product_id);
exception
  -- the whole call is one transaction: any error below leaves no product or variant behind
  when unique_violation then raise exception 'DUPLICATE_SKU';
  when invalid_text_representation or foreign_key_violation then raise exception 'VALIDATION';
end $$;

-- Inclusive Bangkok calendar days. Cancelled orders are excluded from revenue and counted separately.
create function public.dashboard_summary(p_from date, p_to date, p_seller_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Bangkok';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'VALIDATION'; end if;

  return jsonb_build_object(
    'revenue_satang', coalesce((select sum(total_satang) from public.orders
        where status = 'completed' and created_at >= v_from and created_at < v_to
          and (p_seller_id is null or seller_id = p_seller_id)), 0),
    'order_count', (select count(*) from public.orders
        where status = 'completed' and created_at >= v_from and created_at < v_to
          and (p_seller_id is null or seller_id = p_seller_id)),
    'units_sold', coalesce((select sum(i.quantity) from public.order_items i
        join public.orders o on o.id = i.order_id
        where o.status = 'completed' and o.created_at >= v_from and o.created_at < v_to
          and (p_seller_id is null or o.seller_id = p_seller_id)), 0),
    'cancelled_count', (select count(*) from public.orders
        where status = 'cancelled' and created_at >= v_from and created_at < v_to
          and (p_seller_id is null or seller_id = p_seller_id)),
    'cancelled_total_satang', coalesce((select sum(total_satang) from public.orders
        where status = 'cancelled' and created_at >= v_from and created_at < v_to
          and (p_seller_id is null or seller_id = p_seller_id)), 0),
    'by_seller', coalesce((select jsonb_agg(x) from (
        select o.seller_id, p.display_name, count(*) as order_count, sum(o.total_satang) as revenue_satang
        from public.orders o join public.profiles p on p.id = o.seller_id
        where o.status = 'completed' and o.created_at >= v_from and o.created_at < v_to
          and (p_seller_id is null or o.seller_id = p_seller_id)
        group by o.seller_id, p.display_name order by revenue_satang desc) x), '[]'::jsonb),
    'low_stock', coalesce((select jsonb_agg(y) from (
        select v.id as variant_id, pr.name as product_name, v.name as variant_name, v.sku, v.stock
        from public.product_variants v join public.products pr on pr.id = v.product_id
        where v.is_active and pr.is_active and v.stock <= 5 order by v.stock, v.sku limit 50) y), '[]'::jsonb));
end $$;

grant execute on function public.preview_checkout(jsonb),
  public.checkout(uuid, jsonb, text, bigint, bigint),
  public.cancel_order(uuid, text),
  public.adjust_stock(uuid, text, integer, text),
  public.create_product(jsonb, jsonb),
  public.dashboard_summary(date, date, uuid) to authenticated;

-- Postgres grants EXECUTE to PUBLIC by default; close that for everything in public (authenticated grants above stay).
revoke execute on all functions in schema public from public, anon;
-- Trigger functions are never called by clients (triggers do not need EXECUTE).
revoke execute on function public.handle_new_user(), public.set_audit(), public.touch_settings() from authenticated;
