-- Local development data only. Never applied to Supabase Cloud (db push does not run seeds).
insert into public.categories (id, name) values ('00000000-0000-0000-0000-0000000000c1', 'Pins');
insert into public.products (id, category_id, name) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'Starlight Pin');
insert into public.product_variants (id, product_id, name, sku, price_satang, stock) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Chibi A', 'CS-PIN-01', 8500, 20),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'Chibi B', 'CS-PIN-02', 8500, 2);
