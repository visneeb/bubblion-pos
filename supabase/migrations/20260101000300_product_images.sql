-- M3b: product and variant images. New migration; earlier ones are untouched.
-- Design: docs/PRODUCT-IMAGES-PLAN.md
--
--  * image_path (relative path in bucket product-images) on products and product_variants.
--  * Public-read bucket, 1 MiB, webp/jpeg. Active sellers insert and delete; objects are immutable (no UPDATE policy).
--  * A row can only point at a file in its own folder; a referenced file cannot be deleted.
--  * Nothing here touches variants when a product image changes, and store-assets is not touched.

alter table public.products add column image_path text;
alter table public.product_variants add column image_path text;

-- uuid pattern used by the checks and the storage policies
-- products/<product id>/<image uuid>.webp|jpg   variants/<variant id>/<image uuid>.webp|jpg
alter table public.products add constraint products_image_path_check
  check (image_path is null or image_path ~ (
    '^products/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'));
alter table public.product_variants add constraint product_variants_image_path_check
  check (image_path is null or image_path ~ (
    '^variants/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'));

-- one more updatable column each; no INSERT grant (rows are created first, then updated)
grant update (image_path) on public.products, public.product_variants to authenticated;

-- ---------- storage: product images (public read, seller write) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 1048576, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

-- NOTE: inside the subqueries a bare `name` would resolve to products.name / product_variants.name, so the
-- object name is always written objects.name.
-- insert: active seller, correct path shape, and the id in the path is an existing product / variant
create policy product_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images' and public.is_active_seller()
    and case
      when name ~ '^(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
      then case split_part(name, '/', 1)
        when 'products' then exists (select 1 from public.products p where p.id = split_part(objects.name, '/', 2)::uuid)
        else exists (select 1 from public.product_variants v where v.id = split_part(objects.name, '/', 2)::uuid)
      end
      else false
    end
  );

-- list / read through the API for active sellers (orphan report); anonymous users can only fetch a known public URL
create policy product_images_read on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and public.is_active_seller());

-- delete: only files nothing references any more
create policy product_images_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images' and public.is_active_seller()
    and name ~ '^(products|variants)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
    and not exists (select 1 from public.products p where p.image_path = objects.name)
    and not exists (select 1 from public.product_variants v where v.image_path = objects.name)
  );
-- intentionally NO update policy: objects are immutable
