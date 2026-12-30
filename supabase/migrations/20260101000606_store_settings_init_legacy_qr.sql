-- M6C-5 step 606: (1) an Owner-only, idempotent way to create a Store's settings row; (2) the legacy QR belongs to
-- Comic Square only. LOCAL ONLY until the Cloud rollout is approved. Needs 604 and 605.
--
-- (1) A new Store has no settings row and the QR screen only UPDATEs, so nothing could be saved. init_store_settings(p_store_id)
--     creates the row for a Store the caller OWNS: Seller / non-member / unknown Store -> FORBIDDEN (the check is
--     is_store_owner, so another Store's id is just "not an Owner there"). INSERT ... ON CONFLICT DO NOTHING on the primary
--     key (store_id): repeating it, or running it twice at once, can never create a second row and never overwrites one
--     (an existing QR path is untouched). It returns {store_id, created}. No default QR path is ever written.
-- (2) The legacy object 'promptpay/test-qr.png' is Comic Square's. The settings CHECK lets ANY Store name that value, so the
--     old read policy ("a settings row of a Store I belong to points at it") let a member of another Store read it by
--     pointing their own row at the same path. The legacy branch now also requires the row to be Comic Square's.
--     The CHECK is left alone (a Store naming the legacy value only breaks its own preview).
--     shortcut: Comic Square's id is the literal below (verified in migration 600); drop the legacy branch once the PNG is gone.
-- Store-prefixed paths, the other three Storage policies and every table policy are unchanged. No data is touched.
set local lock_timeout = '10s';

do $m6c5a$
begin
  if not exists (select 1 from pg_proc where proname = 'my_stores' and pronamespace = 'public'::regnamespace)
     or exists (select 1 from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id' and not attisdropped) then
    raise exception 'PRECHECK: 604 and 605 must be applied first';
  end if;
  if not exists (select 1 from public.stores where id = '2529147c-41d1-47e6-a5f9-2f9468254d81') then
    raise exception 'PRECHECK: the Comic Square Store (2529147c-41d1-47e6-a5f9-2f9468254d81) does not exist';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'store_assets_read') then
    raise exception 'PRECHECK: store_assets_read is missing';
  end if;
end $m6c5a$;

create function public.init_store_settings(p_store_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_created boolean;
begin
  if not public.is_store_owner(p_store_id) then raise exception 'FORBIDDEN'; end if;
  insert into public.settings (store_id) values (p_store_id) on conflict (store_id) do nothing;
  get diagnostics v_created = row_count;
  return jsonb_build_object('store_id', p_store_id, 'created', v_created);
end $$;

-- this database's default privileges grant EXECUTE to anon/authenticated/service_role directly: name all four
revoke execute on function public.init_store_settings(uuid) from public, anon, authenticated, service_role;
grant execute on function public.init_store_settings(uuid) to authenticated;

drop policy store_assets_read on storage.objects;
create policy store_assets_read on storage.objects for select to authenticated
  using (
    bucket_id = 'store-assets'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/' then public.is_store_member(split_part(name, '/', 1)::uuid)
      when name = 'promptpay/test-qr.png' then exists (
        select 1 from public.settings s
         where s.store_id = '2529147c-41d1-47e6-a5f9-2f9468254d81'
           and s.promptpay_qr_url = objects.name
           and public.is_store_member(s.store_id))
      else false
    end);

do $m6c5b$
declare
  v_f regprocedure := 'public.init_store_settings(uuid)'::regprocedure;
begin
  if not (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = v_f) then
    raise exception 'POSTCHECK: init_store_settings must be SECURITY DEFINER with an empty search_path';
  end if;
  if has_function_privilege('anon', v_f, 'execute') or has_function_privilege('service_role', v_f, 'execute')
     or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid = v_f and a.grantee = 0 and a.privilege_type = 'EXECUTE')
     or not has_function_privilege('authenticated', v_f, 'execute') then
    raise exception 'POSTCHECK: init_store_settings must be executable by authenticated only';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'UPDATE') <> 0 then
    raise exception 'POSTCHECK: a Storage UPDATE policy exists';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'store_assets_read'
        and qual like '%2529147c-41d1-47e6-a5f9-2f9468254d81%') <> 1 then
    raise exception 'POSTCHECK: store_assets_read is not pinned to Comic Square for the legacy path';
  end if;
end $m6c5b$;
