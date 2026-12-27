-- ROLLBACK for M6C-5 step 606 (20260101000606_store_settings_init_legacy_qr.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. Drops init_store_settings and restores the 604 form of
-- store_assets_read (the legacy QR readable by a member of ANY Store whose settings row points at it). No data is touched:
-- settings rows created through init_store_settings stay (they are ordinary rows). One transaction, no CASCADE.
-- Afterwards: npx supabase migration repair --status reverted 20260101000606
set local lock_timeout = '10s';
do $m6c5r$
begin
  if not exists (select 1 from pg_proc where proname = 'init_store_settings' and pronamespace = 'public'::regnamespace) then
    raise exception 'ROLLBACK_REFUSED: 606 is not applied';
  end if;
end $m6c5r$;

drop function public.init_store_settings(uuid);

drop policy store_assets_read on storage.objects;
create policy store_assets_read on storage.objects for select to authenticated
  using (
    bucket_id = 'store-assets'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promptpay/' then public.is_store_member(split_part(name, '/', 1)::uuid)
      when name = 'promptpay/test-qr.png' then exists (select 1 from public.settings s where s.promptpay_qr_url = objects.name and public.is_store_member(s.store_id))
      else false
    end);

do $m6c5s$
begin
  if exists (select 1 from pg_proc where proname = 'init_store_settings' and pronamespace = 'public'::regnamespace)
     or exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'store_assets_read' and qual like '%2529147c%') then
    raise exception 'POSTCHECK: rollback incomplete';
  end if;
end $m6c5s$;
