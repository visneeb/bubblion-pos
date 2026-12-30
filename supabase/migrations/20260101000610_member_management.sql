-- M6E step 610: Store member management, the last-Owner guard, archive audit columns, and the adjust_stock NULL-mode fix.
-- LOCAL ONLY until the Cloud rollout is approved. Needs 609. No front-end change: only the database contract.
--
--   * add_store_member(p_store_id, p_user_id, p_role)            ACTIVE Owner of THAT Store only. Adds a member, or reactivates an inactive one
--                                                                 with the given role. ALREADY_MEMBER when an active membership exists.
--   * update_store_member(p_store_id, p_user_id, p_role, p_active) same caller rule. Changes the role and/or the active flag (NULL = keep).
--   * list_store_members(p_store_id)                              same caller rule. The only way a client can read memberships (store_members has no grants).
--     All three refuse an archived Store (STORE_ARCHIVED, listing excepted) and never reach another Store (FORBIDDEN).
--   * keep_last_owner (BEFORE UPDATE OR DELETE trigger on store_members): a change that would leave a Store with no ACTIVE Owner
--     fails with LAST_OWNER, for every writer (RPC, operator SQL, service role). It locks the stores row FOR NO KEY UPDATE first, so two
--     concurrent demotions of the last two Owners are serialised and the second one fails. Needs READ COMMITTED (ISOLATION_UNSUPPORTED otherwise).
--   * stores.archived_by / archived_at: set by set_store_active when it archives an ACTIVE Store (kept on repeat calls), cleared on unarchive.
--   * adjust_stock: a NULL p_mode now fails with VALIDATION (before: it slipped past the check and failed later on a NOT NULL column).
-- shortcut: the guard counts ACTIVE memberships only; a profile switched off globally (profiles.is_active) is not considered, and TRUNCATE
--           is not guarded. Add a profiles trigger / TRUNCATE guard if either path ever matters.
-- shortcut: a concurrent double add of the same user surfaces the primary-key error (23505) instead of ALREADY_MEMBER.
set local lock_timeout = '10s';

do $m6e0$
begin
  if not exists (select 1 from pg_proc where proname = 'begin_checkout_attempt' and pronamespace = 'public'::regnamespace) then
    raise exception 'PRECHECK: 609 must be applied first';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'keep_last_owner') then
    raise exception 'PRECHECK: 610 is already applied';
  end if;
end $m6e0$;

-- ---------- archive audit ----------
alter table public.stores
  add column archived_by uuid references public.profiles (id) on delete restrict,
  add column archived_at timestamptz;

create or replace function public.set_store_active(p_store_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_active is null then raise exception 'VALIDATION'; end if;
  -- the SET expressions read the OLD row: only archiving an ACTIVE Store records who and when
  update public.stores set
    is_active = p_active,
    archived_by = case when p_active then null when is_active then auth.uid() else archived_by end,
    archived_at = case when p_active then null when is_active then now() else archived_at end
   where id = p_store_id;
  return jsonb_build_object('store_id', p_store_id, 'is_active', p_active);
end $$;

-- ---------- last-Owner guard ----------
create function public.keep_last_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- only a change that removes an ACTIVE Owner from this Store can matter
  if old.is_active and old.role = 'owner'
     and not (tg_op = 'UPDATE' and new.store_id = old.store_id and new.user_id = old.user_id and new.is_active and new.role = 'owner') then
    perform public.require_read_committed();
    perform 1 from public.stores where id = old.store_id for no key update;   -- serialises concurrent Owner removals of this Store (does not block FK checks)
    if not exists (select 1 from public.store_members m
                    where m.store_id = old.store_id and m.user_id <> old.user_id and m.is_active and m.role = 'owner') then
      raise exception 'LAST_OWNER';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function public.keep_last_owner() from public, anon, authenticated, service_role;
create trigger keep_last_owner before update or delete on public.store_members
  for each row execute function public.keep_last_owner();

-- ---------- member management RPCs ----------
create function public.add_store_member(p_store_id uuid, p_user_id uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store_active boolean;
  v_member_active boolean;
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_user_id is null or p_role is null or p_role not in ('owner', 'seller') then raise exception 'VALIDATION'; end if;
  select is_active into v_store_active from public.stores where id = p_store_id for share;
  if not v_store_active then raise exception 'STORE_ARCHIVED'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then raise exception 'NOT_FOUND'; end if;
  select is_active into v_member_active from public.store_members where store_id = p_store_id and user_id = p_user_id for update;
  if found then
    if v_member_active then raise exception 'ALREADY_MEMBER'; end if;
    update public.store_members set is_active = true, role = p_role, updated_at = now() where store_id = p_store_id and user_id = p_user_id;
  else
    insert into public.store_members (store_id, user_id, role, is_active, created_by) values (p_store_id, p_user_id, p_role, true, auth.uid());
  end if;
  return jsonb_build_object('store_id', p_store_id, 'user_id', p_user_id, 'role', p_role, 'is_active', true);
end $$;

create function public.update_store_member(p_store_id uuid, p_user_id uuid, p_role text default null, p_active boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store_active boolean;
  v_role text;
  v_active boolean;
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if p_user_id is null or (p_role is null and p_active is null) or (p_role is not null and p_role not in ('owner', 'seller')) then
    raise exception 'VALIDATION';
  end if;
  -- NO KEY UPDATE, not SHARE: the guard trigger takes the same lock, and a SHARE -> NO KEY UPDATE upgrade would deadlock two concurrent callers
  select is_active into v_store_active from public.stores where id = p_store_id for no key update;
  if not v_store_active then raise exception 'STORE_ARCHIVED'; end if;
  update public.store_members set role = coalesce(p_role, role), is_active = coalesce(p_active, is_active), updated_at = now()
   where store_id = p_store_id and user_id = p_user_id
   returning role, is_active into v_role, v_active;
  if not found then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object('store_id', p_store_id, 'user_id', p_user_id, 'role', v_role, 'is_active', v_active);
end $$;

create function public.list_store_members(p_store_id uuid)
returns table (user_id uuid, display_name text, role text, is_active boolean, profile_active boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  return query
    select m.user_id, p.display_name, m.role, m.is_active, p.is_active, m.created_at
      from public.store_members m join public.profiles p on p.id = m.user_id
     where m.store_id = p_store_id
     order by m.is_active desc, m.role, p.display_name, m.user_id;
end $$;

-- default privileges grant EXECUTE to anon/authenticated/service_role directly: name all four, then grant authenticated only
revoke execute on function public.add_store_member(uuid, uuid, text), public.update_store_member(uuid, uuid, text, boolean),
  public.list_store_members(uuid) from public, anon, authenticated, service_role;
grant execute on function public.add_store_member(uuid, uuid, text), public.update_store_member(uuid, uuid, text, boolean),
  public.list_store_members(uuid) to authenticated;

-- ---------- adjust_stock: NULL mode ----------
-- Same function as 604 except `p_mode is null or`. CREATE OR REPLACE keeps the owner and the ACL.
create or replace function public.adjust_stock(p_store_id uuid, p_variant_id uuid, p_mode text, p_quantity integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_before integer;
  v_after integer;
begin
  if not public.is_store_member(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
  if p_mode is null or p_mode not in ('add', 'remove', 'set') or p_quantity is null or p_quantity < 0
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

-- ---------- postcheck ----------
do $m6e1$
declare
  v_f regprocedure;
begin
  foreach v_f in array array['public.add_store_member(uuid, uuid, text)'::regprocedure,
                             'public.update_store_member(uuid, uuid, text, boolean)'::regprocedure,
                             'public.list_store_members(uuid)'::regprocedure,
                             'public.set_store_active(uuid, boolean)'::regprocedure,
                             'public.keep_last_owner()'::regprocedure,
                             'public.adjust_stock(uuid, uuid, text, integer, text)'::regprocedure] loop
    if not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = v_f) then
      raise exception 'POSTCHECK: % must be SECURITY DEFINER with an empty search_path', v_f;
    end if;
    if has_function_privilege('anon', v_f, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'POSTCHECK: % must not be executable by anon or PUBLIC', v_f;
    end if;
  end loop;
  foreach v_f in array array['public.add_store_member(uuid, uuid, text)'::regprocedure,
                             'public.update_store_member(uuid, uuid, text, boolean)'::regprocedure,
                             'public.list_store_members(uuid)'::regprocedure,
                             'public.set_store_active(uuid, boolean)'::regprocedure] loop
    if not has_function_privilege('authenticated', v_f, 'execute') then
      raise exception 'POSTCHECK: % must be executable by authenticated', v_f;
    end if;
  end loop;
  foreach v_f in array array['public.add_store_member(uuid, uuid, text)'::regprocedure,
                             'public.update_store_member(uuid, uuid, text, boolean)'::regprocedure,
                             'public.list_store_members(uuid)'::regprocedure,
                             'public.keep_last_owner()'::regprocedure] loop
    if has_function_privilege('service_role', v_f, 'execute') then
      raise exception 'POSTCHECK: % must not be executable by service_role', v_f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.keep_last_owner()', 'execute') then
    raise exception 'POSTCHECK: keep_last_owner must not be callable by clients';
  end if;
  if (select count(*) from pg_trigger where tgname = 'keep_last_owner' and tgrelid = 'public.store_members'::regclass and tgenabled = 'O') <> 1 then
    raise exception 'POSTCHECK: keep_last_owner is missing or disabled';
  end if;
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'adjust_stock') <> 1 then
    raise exception 'POSTCHECK: adjust_stock must have exactly one overload';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'stores'
        and column_name in ('archived_by', 'archived_at')) <> 2 then
    raise exception 'POSTCHECK: stores audit columns are missing';
  end if;
end $m6e1$;
