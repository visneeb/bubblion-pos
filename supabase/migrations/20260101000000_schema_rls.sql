-- M1a: schema, constraints, audit triggers, RLS and grants.
-- Writes to orders / order_items / stock_movements / stock happen only in the RPCs (next migration).

-- Nothing is granted by default: every grant below is explicit.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------- tables ----------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete restrict,
  display_name text not null check (btrim(display_name) <> ''),
  role         text not null default 'seller' check (role in ('owner', 'seller')),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (btrim(name) <> ''),
  is_active  boolean not null default true,
  created_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories (id) on delete restrict,
  name        text not null check (btrim(name) <> ''),
  description text,
  is_active   boolean not null default true,
  created_by  uuid references public.profiles (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles (id) on delete restrict,
  updated_at  timestamptz not null default now()
);

create table public.product_variants (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.products (id) on delete restrict,
  name         text not null check (btrim(name) <> ''),
  sku          text not null unique check (btrim(sku) <> ''),
  price_satang bigint not null check (price_satang >= 0),
  stock        integer not null default 0 check (stock >= 0),
  is_active    boolean not null default true,
  created_by   uuid references public.profiles (id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_by   uuid references public.profiles (id) on delete restrict,
  updated_at   timestamptz not null default now()
);
create index product_variants_product_id_idx on public.product_variants (product_id);

create table public.orders (
  id                  uuid primary key default gen_random_uuid(),
  order_no            bigint generated always as identity unique,
  seller_id           uuid not null references public.profiles (id) on delete restrict,
  client_request_id   uuid not null unique,
  status              text not null default 'completed' check (status in ('completed', 'cancelled')),
  payment_method      text not null check (payment_method in ('cash', 'promptpay_qr')),
  subtotal_satang     bigint not null check (subtotal_satang >= 0),
  total_satang        bigint not null check (total_satang >= 0),
  cash_received_satang bigint check (cash_received_satang >= 0),
  change_given_satang bigint check (change_given_satang >= 0),
  cancel_reason       text,
  cancelled_by        uuid references public.profiles (id) on delete restrict,
  cancelled_at        timestamptz,
  created_at          timestamptz not null default now(),
  check (total_satang = subtotal_satang),
  check (status = 'completed'
         or (nullif(btrim(cancel_reason), '') is not null and cancelled_by is not null and cancelled_at is not null)),
  check (payment_method <> 'cash'
         or (cash_received_satang >= total_satang and change_given_satang = cash_received_satang - total_satang)),
  check (payment_method <> 'promptpay_qr'
         or (cash_received_satang is null and change_given_satang is null))
);
create index orders_created_at_idx on public.orders (created_at desc);
create index orders_seller_created_idx on public.orders (seller_id, created_at desc);

create table public.order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders (id) on delete restrict,
  variant_id        uuid not null references public.product_variants (id) on delete restrict,
  product_name      text not null,
  variant_name      text not null,
  sku               text not null,
  unit_price_satang bigint not null check (unit_price_satang >= 0),
  quantity          integer not null check (quantity > 0),
  line_total_satang bigint not null check (line_total_satang = unit_price_satang * quantity)
);
create index order_items_order_id_idx on public.order_items (order_id);

create table public.stock_movements (
  id            uuid primary key default gen_random_uuid(),
  variant_id    uuid not null references public.product_variants (id) on delete restrict,
  type          text not null check (type in ('sale', 'cancel_restore', 'adjust_add', 'adjust_remove', 'adjust_set', 'initial')),
  delta         integer not null,
  stock_before  integer not null check (stock_before >= 0),
  stock_after   integer not null check (stock_after >= 0),
  order_item_id uuid references public.order_items (id) on delete restrict,
  reason        text,
  performed_by  uuid not null references public.profiles (id) on delete restrict,
  created_at    timestamptz not null default now(),
  check (stock_after = stock_before + delta)
);
create index stock_movements_variant_idx on public.stock_movements (variant_id, created_at desc);
-- A cancelled order's line can be restored at most once.
create unique index stock_movements_restore_once
  on public.stock_movements (order_item_id) where type = 'cancel_restore';

create table public.settings (
  id               boolean primary key default true check (id),   -- single row
  promptpay_qr_url text,
  updated_by       uuid references public.profiles (id) on delete restrict,
  updated_at       timestamptz not null default now()
);
insert into public.settings (id) values (true);

-- ---------- helpers ----------
create function public.is_active_seller() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active);
$$;

create function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active and role = 'owner');
$$;
grant execute on function public.is_active_seller(), public.is_owner() to authenticated;

-- ---------- triggers ----------
-- Every auth user gets an active seller profile. Sign-up being disabled is the real gate.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
                           nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Seller'));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Audit columns always come from auth.uid(); client values are overwritten.
create function public.set_audit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger audit before insert or update on public.categories for each row execute function public.set_audit();
create trigger audit before insert or update on public.products for each row execute function public.set_audit();
create trigger audit before insert or update on public.product_variants for each row execute function public.set_audit();

create function public.touch_settings() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger audit before insert or update on public.settings for each row execute function public.touch_settings();

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.stock_movements enable row level security;
alter table public.settings enable row level security;

-- grants (anon gets nothing)
revoke all on all tables in schema public from anon, authenticated;

grant select on public.profiles, public.categories, public.products, public.product_variants,
  public.orders, public.order_items, public.stock_movements, public.settings to authenticated;

grant insert (name, is_active) on public.categories to authenticated;
grant update (name, is_active) on public.categories to authenticated;
grant insert (category_id, name, description, is_active) on public.products to authenticated;
grant update (category_id, name, description, is_active) on public.products to authenticated;
-- no stock column here: stock changes only through RPCs
grant insert (product_id, name, sku, price_satang, is_active) on public.product_variants to authenticated;
grant update (name, sku, price_satang, is_active) on public.product_variants to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant insert (promptpay_qr_url), update (promptpay_qr_url) on public.settings to authenticated;

create policy read_all on public.profiles for select to authenticated using (public.is_active_seller());
create policy update_own_name on public.profiles for update to authenticated
  using (id = auth.uid() and public.is_active_seller()) with check (id = auth.uid());

create policy read on public.categories for select to authenticated using (public.is_active_seller());
create policy ins on public.categories for insert to authenticated with check (public.is_active_seller());
create policy upd on public.categories for update to authenticated
  using (public.is_active_seller()) with check (public.is_active_seller());

create policy read on public.products for select to authenticated using (public.is_active_seller());
create policy ins on public.products for insert to authenticated with check (public.is_active_seller());
create policy upd on public.products for update to authenticated
  using (public.is_active_seller()) with check (public.is_active_seller());

create policy read on public.product_variants for select to authenticated using (public.is_active_seller());
create policy ins on public.product_variants for insert to authenticated with check (public.is_active_seller());
create policy upd on public.product_variants for update to authenticated
  using (public.is_active_seller()) with check (public.is_active_seller());

create policy read on public.orders for select to authenticated using (public.is_active_seller());
create policy read on public.order_items for select to authenticated using (public.is_active_seller());
create policy read on public.stock_movements for select to authenticated using (public.is_active_seller());

create policy read on public.settings for select to authenticated using (public.is_active_seller());
create policy ins_owner on public.settings for insert to authenticated with check (public.is_owner());
create policy upd_owner on public.settings for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- ---------- realtime ----------
alter publication supabase_realtime add table public.categories, public.products, public.product_variants;

-- ---------- storage: PromptPay QR image ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('store-assets', 'store-assets', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
create policy store_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'store-assets' and public.is_active_seller());
create policy store_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'store-assets' and public.is_owner());
create policy store_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'store-assets' and public.is_owner()) with check (bucket_id = 'store-assets' and public.is_owner());
create policy store_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'store-assets' and public.is_owner());
