-- M3a: catalog integrity.
--  * case-insensitive SKU and category-name uniqueness
--  * an active product always has >= 1 active variant (is_active moves behind RPCs that lock the product row)
--  * every product is created through create_product (no direct product INSERT)
--  * a product cannot be put into an inactive category
-- Pre-flight before applying to a database with data (each must return 0 rows):
--   select upper(btrim(sku)) from public.product_variants group by 1 having count(*) > 1;
--   select lower(btrim(name)) from public.categories group by 1 having count(*) > 1;
--   select id from public.products p where is_active and not exists
--     (select 1 from public.product_variants v where v.product_id = p.id and v.is_active);

create unique index product_variants_sku_ci_key on public.product_variants (upper(btrim(sku)));
create unique index categories_name_ci_key on public.categories (lower(btrim(name)));

-- ---------- grants: both privilege paths are revoked explicitly ----------
revoke insert on public.products from authenticated;
revoke insert (category_id, name, description, is_active) on public.products from authenticated;
drop policy ins on public.products;
revoke update (is_active) on public.products from authenticated;
revoke insert (is_active) on public.product_variants from authenticated;
revoke update (is_active) on public.product_variants from authenticated;

-- ---------- inactive category guard ----------
-- Only when the category is being set or changed, so existing products keep an inactive category.
-- FOR SHARE makes a concurrent category deactivation wait for this transaction.
create function public.check_product_category() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_active boolean;
begin
  if new.category_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.category_id is not distinct from old.category_id then return new; end if;
  select is_active into v_active from public.categories where id = new.category_id for share;
  -- an unknown category is left to the foreign key
  if found and not v_active then raise exception 'CATEGORY_INACTIVE'; end if;
  return new;
end $$;
revoke execute on function public.check_product_category() from public, anon, authenticated;
create trigger category_active before insert or update of category_id on public.products
  for each row execute function public.check_product_category();

-- ---------- is_active RPCs ----------
-- Both lock the parent product row first. Two sellers changing different variants of one product
-- therefore queue up, and the second one sees the first one's committed state.
create function public.set_variant_active(p_variant_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_product_id uuid;
  v_product_active boolean;
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;

  select product_id into v_product_id from public.product_variants where id = p_variant_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  select is_active into v_product_active from public.products where id = v_product_id for update;
  perform 1 from public.product_variants where id = p_variant_id for update;

  if not p_active and v_product_active and not exists (
    select 1 from public.product_variants
     where product_id = v_product_id and id <> p_variant_id and is_active) then
    raise exception 'LAST_ACTIVE_VARIANT';
  end if;

  update public.product_variants set is_active = p_active where id = p_variant_id;
  return jsonb_build_object('variant_id', p_variant_id, 'is_active', p_active);
end $$;

create function public.set_product_active(p_product_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_seller() then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;

  perform 1 from public.products where id = p_product_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if p_active and not exists (
    select 1 from public.product_variants where product_id = p_product_id and is_active) then
    raise exception 'NO_ACTIVE_VARIANT';
  end if;

  update public.products set is_active = p_active where id = p_product_id;
  return jsonb_build_object('product_id', p_product_id, 'is_active', p_active);
end $$;

-- PUBLIC gets EXECUTE on new functions unless revoked (default privileges do not cover them): anon must not have it.
revoke execute on function public.set_variant_active(uuid, boolean), public.set_product_active(uuid, boolean) from public, anon;
grant execute on function public.set_variant_active(uuid, boolean), public.set_product_active(uuid, boolean) to authenticated;

-- ---------- create_product: every product has >= 1 variant, >= 1 of them active ----------
-- Same as before, plus an optional per-variant is_active (boolean). The product itself is created active,
-- so a call whose variants are all inactive is rejected and writes nothing.
create or replace function public.create_product(p_product jsonb, p_variants jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_product_id uuid;
  v_variant_id uuid;
  v_stock integer;
  v_active boolean;
  v_any_active boolean := false;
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
       or coalesce(e ->> 'stock', '0') !~ '^[0-9]{1,9}$'
       or (e ? 'is_active' and jsonb_typeof(e -> 'is_active') <> 'boolean') then
      raise exception 'VALIDATION';
    end if;
    v_stock := coalesce(e ->> 'stock', '0')::integer;
    v_active := coalesce((e ->> 'is_active')::boolean, true);
    v_any_active := v_any_active or v_active;

    insert into public.product_variants (product_id, name, sku, price_satang, stock, is_active)
    values (v_product_id, btrim(e ->> 'name'), btrim(e ->> 'sku'), (e ->> 'price_satang')::bigint, v_stock, v_active)
    returning id into v_variant_id;

    if v_stock > 0 then
      insert into public.stock_movements (variant_id, type, delta, stock_before, stock_after, reason, performed_by)
      values (v_variant_id, 'initial', v_stock, 0, v_stock, 'Initial stock', auth.uid());
    end if;
  end loop;

  if not v_any_active then raise exception 'VALIDATION'; end if;
  return jsonb_build_object('product_id', v_product_id);
exception
  -- the whole call is one transaction: any error below leaves no product or variant behind
  when unique_violation then raise exception 'DUPLICATE_SKU';
  when invalid_text_representation or foreign_key_violation then raise exception 'VALIDATION';
end $$;
