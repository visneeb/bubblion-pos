-- M6C-6 step 607: archived Stores are read-only; Owners can archive/unarchive; sale lookup by idempotency key.
-- LOCAL ONLY until the Cloud rollout is approved. Needs 604, 605 and 606.
--
-- Contract (stores.is_active = false is the archive flag; nothing deleted, history stays readable):
--   * READ  : unchanged. Active members of an archived Store still read orders, history, products, settings, QR objects.
--   * WRITE : every INSERT/UPDATE on the seven Store tables of an archived Store fails with STORE_ARCHIVED. One BEFORE
--             trigger = one authoritative rule for ALL write paths: checkout, adjust_stock, cancel_order (so cancelling /
--             restoring stock needs the Store unarchived first), create_product, set_*_active, init_store_settings and the
--             direct RLS inserts/updates (categories, variants, settings, QR path). It takes FOR SHARE on the stores row,
--             so an archive waits for writes already in flight and no write can commit after the archive does.
--             A replay of an existing idempotency key still returns the stored order (it writes nothing).
--             NULL / unknown store ids pass through to the NOT NULL / foreign-key errors as before.
--   * set_store_active(p_store_id, p_active): ACTIVE Owner of THAT Store only (any other caller incl. another Store's
--             Owner: FORBIDDEN), works on an archived Store (that is how it is unarchived), idempotent.
--   * my_stores() also returns is_active so the app can show an archived Store read-only.
--   * find_order_by_request_key(p_store_id, p_key): read-only. A member sees whether THEIR OWN sale with that key exists;
--             an Owner sees any sale of the Store. Never another Store's order (found=false). Works on archived Stores.
-- shortcut: no audit columns on stores (who archived / when); add them with member management (M6E).
set local lock_timeout = '10s';

do $m6c6a$
begin
  if not exists (select 1 from pg_proc where proname = 'init_store_settings' and pronamespace = 'public'::regnamespace) then
    raise exception 'PRECHECK: 604, 605 and 606 must be applied first';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'require_store_active') then
    raise exception 'PRECHECK: 607 is already applied';
  end if;
end $m6c6a$;

create function public.require_store_active() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_active boolean;
begin
  if new.store_id is null then return new; end if;
  select is_active into v_active from public.stores where id = new.store_id for share;
  if found and not v_active then raise exception 'STORE_ARCHIVED'; end if;
  return new;
end $$;
revoke execute on function public.require_store_active() from public, anon, authenticated, service_role;

do $m6c6b$
declare v_t text;
begin
  foreach v_t in array array['categories', 'products', 'product_variants', 'orders', 'order_items', 'stock_movements', 'settings'] loop
    execute format('create trigger require_store_active before insert or update on public.%I
                      for each row execute function public.require_store_active()', v_t);
  end loop;
end $m6c6b$;

create function public.set_store_active(p_store_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;
  update public.stores set is_active = p_active where id = p_store_id;
  return jsonb_build_object('store_id', p_store_id, 'is_active', p_active);
end $$;

create function public.find_order_by_request_key(p_store_id uuid, p_key uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_order public.orders;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  select * into v_order from public.orders
   where client_request_id = p_key and store_id = p_store_id
     and (seller_id = auth.uid() or public.is_store_owner(p_store_id));
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'order_id', v_order.id, 'order_no', v_order.order_no,
    'status', v_order.status, 'total_satang', v_order.total_satang, 'created_at', v_order.created_at);
end $$;

drop function public.my_stores();
create function public.my_stores() returns table (store_id uuid, name text, role text, is_active boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, m.role, s.is_active
    from public.store_members m
    join public.stores s on s.id = m.store_id
    join public.profiles p on p.id = m.user_id
   where m.user_id = auth.uid() and m.is_active and p.is_active
   order by s.name, s.id
$$;

-- default privileges grant EXECUTE to anon/authenticated/service_role directly: name all four
revoke execute on function public.set_store_active(uuid, boolean), public.find_order_by_request_key(uuid, uuid), public.my_stores()
  from public, anon, authenticated, service_role;
grant execute on function public.set_store_active(uuid, boolean), public.find_order_by_request_key(uuid, uuid), public.my_stores()
  to authenticated;

do $m6c6c$
declare
  v_f regprocedure;
begin
  foreach v_f in array array['public.set_store_active(uuid, boolean)'::regprocedure,
                             'public.find_order_by_request_key(uuid, uuid)'::regprocedure,
                             'public.my_stores()'::regprocedure] loop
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
  if has_function_privilege('authenticated', 'public.require_store_active()', 'execute')
     or has_function_privilege('anon', 'public.require_store_active()', 'execute') then
    raise exception 'POSTCHECK: require_store_active must not be callable by clients';
  end if;
  if (select count(*) from pg_trigger where tgname = 'require_store_active') <> 7 then
    raise exception 'POSTCHECK: require_store_active is not on all seven tables';
  end if;
end $m6c6c$;
