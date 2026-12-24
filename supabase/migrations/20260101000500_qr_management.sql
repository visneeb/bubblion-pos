-- M5 phase 5A: owner-only PromptPay QR management (database and Storage security only).
-- New migration; earlier ones are untouched. Local only until the Cloud rollout is approved.
--
--  * settings.promptpay_qr_url is NULL or promptpay/<uuid>.webp|jpg, plus ONE legacy value (the local test PNG).
--  * store-assets: owner-only INSERT of promptpay/<uuid>.webp|jpg; no UPDATE policy (objects are immutable);
--    DELETE is owner-only and refused while settings still points at the object; reads unchanged (active sellers).
--  * Bucket accepts webp/jpeg, 1 MiB. Bucket limits are checked by the Storage API on upload only, so objects that
--    already exist (the legacy PNG) stay readable. They are NOT a path-level rule: the path rule lives in the policy.
--  * Not covered here (accepted, same as R17): the Storage API trusts the declared Content-Type, so bytes are not sniffed.

alter table public.settings add constraint settings_qr_path_check
  check (
    promptpay_qr_url is null
    or promptpay_qr_url ~ '^promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
    -- shortcut: one exact legacy value kept so the existing local test QR stays valid; harmless on Cloud (no such
    -- object there). Drop this line once the owner has replaced the test QR through the M5 UI.
    or promptpay_qr_url = 'promptpay/test-qr.png'
  );

update storage.buckets
   set file_size_limit = 1048576, allowed_mime_types = array['image/webp', 'image/jpeg']
 where id = 'store-assets';

drop policy store_assets_insert on storage.objects;
drop policy store_assets_update on storage.objects;
drop policy store_assets_delete on storage.objects;

-- insert: owner only, and only the new path shape. The legacy PNG can never be uploaded again.
create policy store_assets_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-assets' and public.is_owner()
    and name ~ '^promptpay/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
  );

-- delete: owner only, and never the object the setting currently points at.
-- (A bare `name` inside the subquery would resolve to a settings column if one existed; always write objects.name.)
create policy store_assets_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'store-assets' and public.is_owner()
    and not exists (select 1 from public.settings s where s.promptpay_qr_url = objects.name)
  );

-- intentionally NO update policy: objects are immutable (no overwrite, no rename, no move).
-- store_assets_read (active sellers) is unchanged: checkout still signs the URL.
