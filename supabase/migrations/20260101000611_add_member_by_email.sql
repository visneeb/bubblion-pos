-- M6E step 611: add_store_member_by_email(p_store_id, p_email, p_role). Existing logins only: no account is created.
-- ACTIVE Owner of THAT Store only (checked BEFORE the lookup, so a non-owner learns nothing about which emails exist).
-- Resolves the email in auth.users (case-insensitive) and delegates to add_store_member, which owns every other rule
-- (role, archived Store, ALREADY_MEMBER, reactivation, created_by). Unknown email -> NOT_FOUND.
-- shortcut: an Owner can probe which emails have an account (NOT_FOUND vs success); acceptable for Owners of a small shop, upgrade to an invite flow if Owners stop being trusted.
create function public.add_store_member_by_email(p_store_id uuid, p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v_user uuid;
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_email is null or v_email = '' then raise exception 'VALIDATION'; end if;
  select id into v_user from auth.users where lower(email) = v_email limit 1;
  if v_user is null then raise exception 'NOT_FOUND'; end if;
  return public.add_store_member(p_store_id, v_user, p_role);
end $$;

revoke execute on function public.add_store_member_by_email(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.add_store_member_by_email(uuid, text, text) to authenticated;

do $m6e2$
declare
  v_f regprocedure := 'public.add_store_member_by_email(uuid, text, text)'::regprocedure;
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
end $m6e2$;

-- suggest_member_emails(p_store_id, p_prefix): autocomplete for the add form. Active Owner of THAT Store only; the prefix must be
-- at least 3 characters and at most 5 emails come back, never anyone already an active member here. Without these limits any Owner could list every login.
-- shortcut: any Owner can still page through logins of other Stores by prefix; upgrade to invites if that is not acceptable.
create function public.suggest_member_emails(p_store_id uuid, p_prefix text) returns table (email text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_prefix text := lower(btrim(p_prefix));
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  if v_prefix is null or length(v_prefix) < 3 then return; end if;
  return query
    select u.email::text from auth.users u
     where lower(u.email) like replace(replace(replace(v_prefix, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
       and not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = u.id and m.is_active)
     order by u.email limit 5;
end $$;

revoke execute on function public.suggest_member_emails(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.suggest_member_emails(uuid, text) to authenticated;
