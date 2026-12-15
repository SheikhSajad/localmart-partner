-- =====================================================================
-- LocalMart (working name) — multi-store grocery delivery
-- Supabase schema: run once in the SQL editor (or as a migration).
-- Customers: Flutter app. Dealers (stores): web panel (next phase).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Types ----------
do $$ begin
  create type order_status as enum
    ('placed','accepted','packed','out_for_delivery','delivered','cancelled');
exception when duplicate_object then null; end $$;

-- ---------- Profiles ----------
create table if not exists profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  phone       text,
  role        text not null default 'customer'
              check (role in ('customer','dealer','admin')),
  created_at  timestamptz not null default now()
);

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, phone) values (new.id, new.phone)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- ---------- Stores (one row per onboarded shop) ----------
create table if not exists stores (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  description           text,
  logo_url              text,
  banner_url            text,
  phone                 text,
  address               text,
  locality              text,
  lat                   double precision,
  lng                   double precision,
  is_open               boolean not null default true,   -- dealer toggles daily
  is_active             boolean not null default false,  -- platform approves
  min_order             numeric(10,2) not null default 0,
  delivery_fee          numeric(10,2) not null default 0,
  free_delivery_above   numeric(10,2),
  delivery_eta_minutes  int not null default 30,
  commission_percent    numeric(5,2) not null default 0, -- 0 now, charge later
  created_at            timestamptz not null default now()
);

-- Dealer logins mapped to stores (a store can have several staff)
create table if not exists store_members (
  store_id   uuid references stores(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete cascade,
  role       text not null default 'owner' check (role in ('owner','staff')),
  primary key (store_id, user_id)
);

create or replace function is_store_member(p_store uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from store_members
                 where store_id = p_store and user_id = auth.uid());
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- ---------- Catalogue ----------
-- Global categories keep browsing consistent across stores.
create table if not exists categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  icon_url    text,
  sort_order  int not null default 0,
  is_active   boolean not null default true
);

create table if not exists products (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references stores(id) on delete cascade,
  category_id   uuid references categories(id) on delete set null,
  name          text not null,
  description   text,
  image_url     text,
  unit          text,                       -- "1 kg", "500 ml", "1 pc"
  mrp           numeric(10,2),
  price         numeric(10,2) not null check (price >= 0),
  stock         int check (stock is null or stock >= 0), -- null = not tracked
  is_available  boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists products_store_cat_idx on products(store_id, category_id);
create index if not exists products_name_idx on products(store_id, lower(name));

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists products_touch on products;
create trigger products_touch before update on products
  for each row execute function touch_updated_at();

-- Categories that actually have products in a given store
create or replace view store_categories with (security_invoker = true) as
  select p.store_id, c.id as category_id, c.name, c.icon_url, c.sort_order,
         count(*)::int as product_count
  from products p join categories c on c.id = p.category_id
  where c.is_active
  group by p.store_id, c.id, c.name, c.icon_url, c.sort_order;

-- ---------- Addresses ----------
create table if not exists addresses (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  label       text not null default 'Home',
  full_name   text not null,
  phone       text not null,
  line1       text not null,
  landmark    text,
  locality    text not null,
  lat         double precision,
  lng         double precision,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists addresses_user_idx on addresses(user_id);

-- ---------- Orders ----------
create table if not exists orders (
  id                 uuid primary key default gen_random_uuid(),
  order_no           bigint generated always as identity,
  customer_id        uuid not null references auth.users(id),
  store_id           uuid not null references stores(id),
  status             order_status not null default 'placed',
  address            jsonb not null,           -- snapshot at order time
  items_total        numeric(10,2) not null,
  delivery_fee       numeric(10,2) not null default 0,
  grand_total        numeric(10,2) not null,
  commission_amount  numeric(10,2) not null default 0,
  payment_method     text not null default 'cod',
  payment_status     text not null default 'pending',
  note               text,
  cancel_reason      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists orders_customer_idx on orders(customer_id, created_at desc);
create index if not exists orders_store_idx on orders(store_id, created_at desc);
drop trigger if exists orders_touch on orders;
create trigger orders_touch before update on orders
  for each row execute function touch_updated_at();

create table if not exists order_items (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references orders(id) on delete cascade,
  product_id  uuid references products(id) on delete set null,
  name        text not null,
  unit        text,
  image_url   text,
  price       numeric(10,2) not null,
  mrp         numeric(10,2),
  qty         int not null check (qty > 0),
  line_total  numeric(10,2) not null
);
create index if not exists order_items_order_idx on order_items(order_id);

-- Status timeline
create table if not exists order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references orders(id) on delete cascade,
  status      order_status not null,
  created_at  timestamptz not null default now()
);

create or replace function log_order_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into order_events(order_id, status) values (new.id, new.status);
  end if;
  return new;
end $$;
drop trigger if exists orders_event_log on orders;
create trigger orders_event_log after insert or update of status on orders
  for each row execute function log_order_event();

-- =====================================================================
-- RPCs (all order writes go through these — prices are never trusted
-- from the client)
-- =====================================================================

-- p_items: [{"product_id": "...", "qty": 2}, ...]
create or replace function place_order(
  p_store_id uuid, p_address_id uuid, p_items jsonb, p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_store stores%rowtype;
  v_addr addresses%rowtype;
  v_item jsonb;
  v_prod products%rowtype;
  v_qty int;
  v_items_total numeric(10,2) := 0;
  v_fee numeric(10,2);
  v_order_id uuid;
begin
  if v_uid is null then raise exception 'Please log in to place an order'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;

  select * into v_store from stores where id = p_store_id;
  if not found or not v_store.is_active then raise exception 'Store not available'; end if;
  if not v_store.is_open then raise exception '% is closed right now', v_store.name; end if;

  select * into v_addr from addresses where id = p_address_id and user_id = v_uid;
  if not found then raise exception 'Please choose a delivery address'; end if;

  insert into orders (customer_id, store_id, address, items_total, delivery_fee,
                      grand_total, note)
  values (v_uid, p_store_id,
          jsonb_build_object('label', v_addr.label, 'full_name', v_addr.full_name,
            'phone', v_addr.phone, 'line1', v_addr.line1, 'landmark', v_addr.landmark,
            'locality', v_addr.locality, 'lat', v_addr.lat, 'lng', v_addr.lng),
          0, 0, 0, nullif(trim(p_note), ''))
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;

    select * into v_prod from products
      where id = (v_item->>'product_id')::uuid and store_id = p_store_id
      for update;
    if not found or not v_prod.is_available then
      raise exception 'An item in your cart is no longer available';
    end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_qty then
        raise exception 'Only % left of %', v_prod.stock, v_prod.name;
      end if;
      update products set stock = stock - v_qty where id = v_prod.id;
    end if;

    insert into order_items (order_id, product_id, name, unit, image_url,
                             price, mrp, qty, line_total)
    values (v_order_id, v_prod.id, v_prod.name, v_prod.unit, v_prod.image_url,
            v_prod.price, v_prod.mrp, v_qty, v_prod.price * v_qty);
    v_items_total := v_items_total + v_prod.price * v_qty;
  end loop;

  if v_items_total < v_store.min_order then
    raise exception 'Minimum order at % is ₹%', v_store.name, v_store.min_order;
  end if;

  v_fee := case when v_store.free_delivery_above is not null
                 and v_items_total >= v_store.free_delivery_above
                then 0 else v_store.delivery_fee end;

  update orders set
    items_total = v_items_total,
    delivery_fee = v_fee,
    grand_total = v_items_total + v_fee,
    commission_amount = round(v_items_total * v_store.commission_percent / 100, 2)
  where id = v_order_id;

  return v_order_id;
end $$;

-- Customer cancels (only before the store accepts)
create or replace function cancel_order(p_order_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_order orders%rowtype;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.customer_id <> auth.uid() and not is_store_member(v_order.store_id) then
    raise exception 'Not allowed';
  end if;
  if v_order.customer_id = auth.uid() and v_order.status <> 'placed' then
    raise exception 'The store has already accepted this order. Please call them.';
  end if;
  if v_order.status in ('delivered','cancelled') then
    raise exception 'Order already %', v_order.status;
  end if;

  update orders set status = 'cancelled', cancel_reason = p_reason where id = p_order_id;
  -- put tracked stock back
  update products p set stock = p.stock + oi.qty
    from order_items oi
    where oi.order_id = p_order_id and oi.product_id = p.id and p.stock is not null;
end $$;

-- Dealer moves an order forward (used by the dealer web panel)
create or replace function update_order_status(p_order_id uuid, p_status order_status)
returns void language plpgsql security definer set search_path = public as $$
declare v_order orders%rowtype;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not is_store_member(v_order.store_id) and not is_admin() then
    raise exception 'Not allowed';
  end if;
  if p_status = 'cancelled' then
    perform cancel_order(p_order_id, 'Cancelled by store'); return;
  end if;
  if not (
       (v_order.status = 'placed'           and p_status = 'accepted')
    or (v_order.status = 'accepted'         and p_status = 'packed')
    or (v_order.status = 'packed'           and p_status = 'out_for_delivery')
    or (v_order.status = 'out_for_delivery' and p_status = 'delivered')
  ) then
    raise exception 'Cannot move order from % to %', v_order.status, p_status;
  end if;
  update orders set status = p_status,
    payment_status = case when p_status = 'delivered' and payment_method = 'cod'
                          then 'paid' else payment_status end
  where id = p_order_id;
end $$;

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table profiles      enable row level security;
alter table stores        enable row level security;
alter table store_members enable row level security;
alter table categories    enable row level security;
alter table products      enable row level security;
alter table addresses     enable row level security;
alter table orders        enable row level security;
alter table order_items   enable row level security;
alter table order_events  enable row level security;

-- profiles
drop policy if exists "own profile read" on profiles;
create policy "own profile read" on profiles for select using (id = auth.uid() or is_admin());
drop policy if exists "own profile update" on profiles;
create policy "own profile update" on profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- users can't promote themselves to dealer/admin
create or replace function guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and not is_admin() then
    raise exception 'Not allowed to change role';
  end if;
  return new;
end $$;
drop trigger if exists profiles_role_guard on profiles;
create trigger profiles_role_guard before update on profiles
  for each row execute function guard_profile_role();

-- stores: public sees active stores; members manage their own
drop policy if exists "stores read" on stores;
create policy "stores read" on stores for select
  using (is_active or is_store_member(id) or is_admin());
drop policy if exists "stores member update" on stores;
create policy "stores member update" on stores for update
  using (is_store_member(id) or is_admin());
drop policy if exists "stores admin insert" on stores;
create policy "stores admin insert" on stores for insert with check (is_admin());

-- store_members
drop policy if exists "members read own" on store_members;
create policy "members read own" on store_members for select
  using (user_id = auth.uid() or is_admin());
drop policy if exists "members admin write" on store_members;
create policy "members admin write" on store_members for all
  using (is_admin()) with check (is_admin());

-- categories
drop policy if exists "categories read" on categories;
create policy "categories read" on categories for select using (true);
drop policy if exists "categories admin write" on categories;
create policy "categories admin write" on categories for all
  using (is_admin()) with check (is_admin());

-- products
drop policy if exists "products read" on products;
create policy "products read" on products for select using (
  exists (select 1 from stores s where s.id = store_id and s.is_active)
  or is_store_member(store_id) or is_admin());
drop policy if exists "products member write" on products;
create policy "products member write" on products for all
  using (is_store_member(store_id) or is_admin())
  with check (is_store_member(store_id) or is_admin());

-- addresses
drop policy if exists "addresses own" on addresses;
create policy "addresses own" on addresses for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- orders (writes only via RPCs above)
drop policy if exists "orders read" on orders;
create policy "orders read" on orders for select using (
  customer_id = auth.uid() or is_store_member(store_id) or is_admin());

drop policy if exists "order items read" on order_items;
create policy "order items read" on order_items for select using (
  exists (select 1 from orders o where o.id = order_id and
    (o.customer_id = auth.uid() or is_store_member(o.store_id) or is_admin())));

drop policy if exists "order events read" on order_events;
create policy "order events read" on order_events for select using (
  exists (select 1 from orders o where o.id = order_id and
    (o.customer_id = auth.uid() or is_store_member(o.store_id) or is_admin())));

-- Live order status in the app
do $$ begin
  alter publication supabase_realtime add table orders;
exception when duplicate_object then null; end $$;

-- =====================================================================
-- Storage: product images (path: <store_id>/<file>)
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;

drop policy if exists "product images public read" on storage.objects;
create policy "product images public read" on storage.objects for select
  using (bucket_id = 'product-images');

drop policy if exists "product images member write" on storage.objects;
create policy "product images member write" on storage.objects for all
  using (bucket_id = 'product-images' and exists (
    select 1 from store_members m
    where m.user_id = auth.uid() and m.store_id::text = (storage.foldername(name))[1]))
  with check (bucket_id = 'product-images' and exists (
    select 1 from store_members m
    where m.user_id = auth.uid() and m.store_id::text = (storage.foldername(name))[1]));
