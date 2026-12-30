-- M6E step 612: create_store(p_name). Any signed-in ACTIVE account can open a new Store and becomes its first Owner.
-- One transaction: stores row (created_by = caller) + active Owner membership + the settings row (so the QR screen has something to update).
-- Name: trimmed, 1..80 characters, else VALIDATION. At most 10 Stores per creator (STORE_LIMIT) so one account cannot fill the table.
-- shortcut: the limit counts stores.created_by, archived ones included; raise it or move it to a profile setting when a real plan exists.
-- Needs 604 (settings.store_id) and 610 (keep_last_owner only fires on UPDATE/DELETE, so the first-Owner insert is fine).
create function public.create_store(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(p_name);
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and is_active) then raise exception 'FORBIDDEN'; end if;
  if v_name is null or v_name = '' or length(v_name) > 80 then raise exception 'VALIDATION'; end if;
  -- serialize one creator's concurrent calls so the limit cannot be passed by racing
  perform pg_advisory_xact_lock(hashtextextended('create_store:' || v_uid::text, 0));
  if (select count(*) from public.stores where created_by = v_uid) >= 10 then raise exception 'STORE_LIMIT'; end if;
  insert into public.stores (name, created_by) values (v_name, v_uid) returning id into v_id;
  insert into public.store_members (store_id, user_id, role, is_active, created_by) values (v_id, v_uid, 'owner', true, v_uid);
  insert into public.settings (store_id) values (v_id);
  return jsonb_build_object('store_id', v_id, 'name', v_name);
end $$;

revoke execute on function public.create_store(text) from public, anon, authenticated, service_role;
grant execute on function public.create_store(text) to authenticated;

do $m6e3$
declare
  v_f regprocedure := 'public.create_store(text)'::regprocedure;
begin
  if not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = v_f) then
    raise exception 'POSTCHECK: % must be SECURITY DEFINER with an empty search_path', v_f;
  end if;
  if has_function_privilege('anon', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute')
     or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'POSTCHECK: % must not be executable by anon, PUBLIC or service_role', v_f;
  end if;
  if not has_function_privilege('authenticated', v_f, 'execute') then
    raise exception 'POSTCHECK: % must be executable by authenticated', v_f;
  end if;
end $m6e3$;
