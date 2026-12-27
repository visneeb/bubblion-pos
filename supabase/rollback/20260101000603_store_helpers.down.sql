-- ROLLBACK for M6C-1 step 2 (20260101000603_store_helpers.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only. Prerequisite: 604 (policies and RPCs that call the helpers) is rolled
-- back first. If it is not, DROP FUNCTION fails on policy dependencies; the check below also refuses when an RPC or
-- Storage policy body still mentions a helper (function bodies are not tracked as dependencies).
-- Dropping the helpers deletes no data. LIMITATION: if 604 was applied and you drop only these helpers, every policy
-- that referenced them is gone with a failed statement, never silently; do not CASCADE.
-- One DO block = all-or-nothing. Afterwards: npx supabase migration repair --status reverted 20260101000603
do $down$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
               and p.proname not in ('is_store_member', 'is_store_owner')
               and (p.prosrc like '%is_store_member%' or p.prosrc like '%is_store_owner%')) then
    raise exception 'ROLLBACK_REFUSED: a function still calls the store helpers; roll back 604 first';
  end if;
  if exists (select 1 from pg_policies where schemaname in ('public', 'storage')
               and (coalesce(qual, '') ~ 'is_store_(member|owner)' or coalesce(with_check, '') ~ 'is_store_(member|owner)')) then
    raise exception 'ROLLBACK_REFUSED: a policy still calls the store helpers; roll back 604 first';
  end if;
  drop function public.is_store_member(uuid);
  drop function public.is_store_owner(uuid);
end $down$;
