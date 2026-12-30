-- Local development data only. Never applied to Supabase Cloud (db push does not run seeds).
-- Every row names its Store: since migration 605 nothing fills store_id. Comic Square is the Store created by migration
-- 20260101000600 (fixed id below), so it already exists when this runs. No auth users are seeded, hence no
-- store_members rows: members come from the signup flow plus supabase/tests/provision-local-owner.mjs.
insert into public.categories (id, store_id, name) values
  ('00000000-0000-0000-0000-0000000000c1', '2529147c-41d1-47e6-a5f9-2f9468254d81', 'Pins');
insert into public.products (id, store_id, category_id, name) values
  ('00000000-0000-0000-0000-0000000000a1', '2529147c-41d1-47e6-a5f9-2f9468254d81', '00000000-0000-0000-0000-0000000000c1', 'Starlight Pin');
insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values
  ('00000000-0000-0000-0000-0000000000b1', '2529147c-41d1-47e6-a5f9-2f9468254d81', '00000000-0000-0000-0000-0000000000a1', 'Chibi A', 'CS-PIN-01', 8500, 20),
  ('00000000-0000-0000-0000-0000000000b2', '2529147c-41d1-47e6-a5f9-2f9468254d81', '00000000-0000-0000-0000-0000000000a1', 'Chibi B', 'CS-PIN-02', 8500, 2);
