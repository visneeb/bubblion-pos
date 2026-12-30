-- M6C-1 step 2: Store-scoped authorization helpers. LOCAL ONLY until the Cloud rollout is approved.
--
--   is_store_member(p_store_id uuid)  true when the caller has an ACTIVE membership of that Store (any role) AND an
--                                     active profile (profiles.is_active stays the global kill switch).
--   is_store_owner(p_store_id uuid)   the same, and the membership role is 'owner'.
--
-- Nothing uses them yet: policies and RPCs switch over in 604, so access is unchanged by this migration. Unknown users,
-- NULL Store ids, unknown Stores and inactive memberships/profiles all return false (never NULL, never an error).
-- The caller comes only from auth.uid(); there is no user-id argument. SECURITY DEFINER with an empty search_path (every
-- name is schema-qualified) lets them read store_members, which clients cannot touch: no policy, no grants, so there
-- is no RLS recursion either. A Store's own is_active (archive flag) is deliberately NOT checked yet: no archive
-- feature exists; decide that together with Store archiving.
--
-- Privileges: this database's default privileges grant EXECUTE on every new function to anon, authenticated and
-- service_role directly (not only through PUBLIC), so `revoke ... from public` is NOT enough. The REVOKE below names
-- public, anon, authenticated and service_role, then only authenticated is granted. The final DO block proves it.
set local lock_timeout = '10s';

create function public.is_store_member(p_store_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select true
      from public.store_members m
      join public.profiles p on p.id = m.user_id
     where m.store_id = p_store_id and m.user_id = auth.uid() and m.is_active and p.is_active), false)
$$;

create function public.is_store_owner(p_store_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select true
      from public.store_members m
      join public.profiles p on p.id = m.user_id
     where m.store_id = p_store_id and m.user_id = auth.uid() and m.is_active and m.role = 'owner' and p.is_active), false)
$$;

revoke execute on function public.is_store_member(uuid), public.is_store_owner(uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_store_member(uuid), public.is_store_owner(uuid) to authenticated;

do $m6c1b$
declare
  v_f regprocedure;
begin
  foreach v_f in array array['public.is_store_member(uuid)'::regprocedure, 'public.is_store_owner(uuid)'::regprocedure] loop
    if not (select prosecdef and proconfig = array['search_path=""'] and provolatile = 's' and prorettype = 'boolean'::regtype
              from pg_proc where oid = v_f) then
      raise exception 'POSTCHECK: % must be STABLE SECURITY DEFINER returning boolean with an empty search_path', v_f;
    end if;
    if has_function_privilege('anon', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'POSTCHECK: % is executable by PUBLIC, anon or service_role', v_f;
    end if;
    if not has_function_privilege('authenticated', v_f, 'execute') then
      raise exception 'POSTCHECK: % is not executable by authenticated', v_f;
    end if;
  end loop;
end $m6c1b$;
