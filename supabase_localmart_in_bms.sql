-- =====================================================================
-- LocalMart inside the bms project, in its own schema "localmart".
-- Nothing in public, fees or bms tables is touched. To move LocalMart to its
-- own project later: dump the localmart schema + its users.
-- =====================================================================
create schema if not exists localmart;
grant usage on schema localmart to anon, authenticated, service_role;
alter default privileges in schema localmart grant all on tables to anon, authenticated, service_role;
alter default privileges in schema localmart grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema localmart grant execute on functions to anon, authenticated, service_role;
set search_path = localmart, public;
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

create or replace function localmart.handle_new_user() returns trigger
language plpgsql security definer set search_path = localmart, public as $$
begin
  insert into profiles (id, phone) values (new.id, new.phone)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists localmart_on_auth_user_created on auth.users;
create trigger localmart_on_auth_user_created
  after insert on auth.users
  for each row execute function localmart.handle_new_user();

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
language sql stable security definer set search_path = localmart, public as $$
  select exists (select 1 from store_members
                 where store_id = p_store and user_id = auth.uid());
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = localmart, public as $$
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
language plpgsql security definer set search_path = localmart, public as $$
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
language plpgsql security definer set search_path = localmart, public as $$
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
returns void language plpgsql security definer set search_path = localmart, public as $$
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
returns void language plpgsql security definer set search_path = localmart, public as $$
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
language plpgsql security definer set search_path = localmart, public as $$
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
  alter publication supabase_realtime add table localmart.orders;
exception when duplicate_object then null; end $$;

-- =====================================================================
-- Storage: product images (path: <store_id>/<file>)
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('localmart-products', 'localmart-products', true)
on conflict (id) do nothing;

drop policy if exists "localmart products public read" on storage.objects;
create policy "localmart products public read" on storage.objects for select
  using (bucket_id = 'localmart-products');

drop policy if exists "localmart products member write" on storage.objects;
create policy "localmart products member write" on storage.objects for all
  using (bucket_id = 'localmart-products' and exists (
    select 1 from store_members m
    where m.user_id = auth.uid() and m.store_id::text = (storage.foldername(name))[1]))
  with check (bucket_id = 'localmart-products' and exists (
    select 1 from store_members m
    where m.user_id = auth.uid() and m.store_id::text = (storage.foldername(name))[1]));


-- =====================================================================
-- LocalMart — additions for the partner (store owner) web panel.
-- Run AFTER schema.sql. Safe to run more than once.
-- =====================================================================

-- Store owners may edit their store, but not approval or commission.
create or replace function guard_store_fields() returns trigger
language plpgsql security definer set search_path = localmart, public as $$
begin
  if not is_admin() and (
       new.is_active is distinct from old.is_active
    or new.commission_percent is distinct from old.commission_percent) then
    raise exception 'Only the LocalMart admin can change approval or commission';
  end if;
  return new;
end $$;
drop trigger if exists stores_guard on stores;
create trigger stores_guard before update on stores
  for each row execute function guard_store_fields();

-- Admin: give a dealer login access to a store, by email.
-- Create the login first: Supabase → Authentication → Users → Add user
-- (email + password, tick "Auto confirm").
create or replace function admin_add_store_member(
  p_store_id uuid, p_email text, p_role text default 'owner'
) returns void
language plpgsql security definer set search_path = localmart, public as $$
declare v_uid uuid;
begin
  if not is_admin() then raise exception 'Not allowed'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then
    raise exception 'No login found for %. Add it in Supabase → Authentication → Users first.', p_email;
  end if;
  insert into store_members (store_id, user_id, role)
  values (p_store_id, v_uid, p_role)
  on conflict (store_id, user_id) do update set role = excluded.role;
  update profiles set role = 'dealer' where id = v_uid and role = 'customer';
end $$;

-- Admin: who can log in to which store
create or replace function admin_store_members()
returns table (store_id uuid, email text, role text)
language sql stable security definer set search_path = localmart, public as $$
  select m.store_id, u.email::text, m.role
  from store_members m join auth.users u on u.id = m.user_id
  where is_admin();
$$;

revoke execute on function admin_add_store_member(uuid, text, text) from anon;
revoke execute on function admin_store_members() from anon;

-- Faster order lists for the panel
create index if not exists orders_store_status_idx on orders (store_id, status, created_at desc);


-- =====================================================================
-- LocalMart — delivery boys (riders). Run after schema.sql and
-- supabase_partner.sql. Safe to run more than once.
-- =====================================================================

-- 1. Riders are store members with role 'rider'
alter table store_members drop constraint if exists store_members_role_check;
alter table store_members add constraint store_members_role_check
  check (role in ('owner', 'staff', 'rider'));

-- Managers = owner/staff only (riders must not edit products or see all orders)
create or replace function is_store_member(p_store uuid) returns boolean
language sql stable security definer set search_path = localmart, public as $$
  select exists (select 1 from store_members
                 where store_id = p_store and user_id = auth.uid() and role in ('owner', 'staff'));
$$;
create or replace function is_store_rider(p_store uuid) returns boolean
language sql stable security definer set search_path = localmart, public as $$
  select exists (select 1 from store_members
                 where store_id = p_store and user_id = auth.uid() and role = 'rider');
$$;

-- 2. Order fields for delivery
alter table orders
  add column if not exists rider_id uuid references auth.users(id),
  add column if not exists picked_up_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists cash_collected numeric(10,2),
  add column if not exists cash_settled boolean not null default false;
create index if not exists orders_rider_idx on orders (rider_id, created_at desc);

-- 3. Read access: a rider sees only orders assigned to them
drop policy if exists "orders read" on orders;
create policy "orders read" on orders for select using (
  customer_id = auth.uid() or rider_id = auth.uid() or is_store_member(store_id) or is_admin());
drop policy if exists "order items read" on order_items;
create policy "order items read" on order_items for select using (
  exists (select 1 from orders o where o.id = order_id and
    (o.customer_id = auth.uid() or o.rider_id = auth.uid() or is_store_member(o.store_id) or is_admin())));
drop policy if exists "order events read" on order_events;
create policy "order events read" on order_events for select using (
  exists (select 1 from orders o where o.id = order_id and
    (o.customer_id = auth.uid() or o.rider_id = auth.uid() or is_store_member(o.store_id) or is_admin())));
drop policy if exists "stores read" on stores;
create policy "stores read" on stores for select
  using (is_active or is_store_member(id) or is_store_rider(id) or is_admin());

-- product photos: managers only
drop policy if exists "localmart products member write" on storage.objects;
create policy "localmart products member write" on storage.objects for all
  using (bucket_id = 'localmart-products' and exists (
    select 1 from store_members m where m.user_id = auth.uid() and m.role in ('owner', 'staff')
      and m.store_id::text = (storage.foldername(name))[1]))
  with check (bucket_id = 'localmart-products' and exists (
    select 1 from store_members m where m.user_id = auth.uid() and m.role in ('owner', 'staff')
      and m.store_id::text = (storage.foldername(name))[1]));

-- 4. Store owner: list / add / remove delivery boys
create or replace function store_riders(p_store_id uuid)
returns table (user_id uuid, email text, full_name text, phone text)
language sql stable security definer set search_path = localmart, public as $$
  select m.user_id, u.email::text, p.full_name, p.phone
  from store_members m join auth.users u on u.id = m.user_id
  left join profiles p on p.id = m.user_id
  where m.store_id = p_store_id and m.role = 'rider'
    and (is_store_member(p_store_id) or is_admin());
$$;

create or replace function store_add_rider(p_store_id uuid, p_email text) returns void
language plpgsql security definer set search_path = localmart, public as $$
declare v_uid uuid;
begin
  if not (is_store_member(p_store_id) or is_admin()) then raise exception 'Not allowed'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then
    raise exception 'No account for %. Ask the delivery boy to create one at mart.sbnapps.com/rider first.', p_email;
  end if;
  if exists (select 1 from store_members where store_id = p_store_id and user_id = v_uid and role <> 'rider') then
    raise exception '% already manages this store', p_email;
  end if;
  insert into store_members (store_id, user_id, role) values (p_store_id, v_uid, 'rider')
  on conflict (store_id, user_id) do nothing;
end $$;

create or replace function store_remove_rider(p_store_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = localmart, public as $$
begin
  if not (is_store_member(p_store_id) or is_admin()) then raise exception 'Not allowed'; end if;
  delete from store_members where store_id = p_store_id and user_id = p_user_id and role = 'rider';
end $$;

-- 5. Store owner: assign an order to a delivery boy (null = unassign)
create or replace function assign_rider(p_order_id uuid, p_rider_id uuid) returns void
language plpgsql security definer set search_path = localmart, public as $$
declare v_order orders%rowtype;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (is_store_member(v_order.store_id) or is_admin()) then raise exception 'Not allowed'; end if;
  if v_order.status in ('delivered', 'cancelled') then raise exception 'Order is already %', v_order.status; end if;
  if p_rider_id is not null and not exists (select 1 from store_members
      where store_id = v_order.store_id and user_id = p_rider_id and role = 'rider') then
    raise exception 'That person is not a delivery boy of this store';
  end if;
  update orders set rider_id = p_rider_id where id = p_order_id;
end $$;

-- 6. Delivery boy: picked up / delivered (+ cash collected)
create or replace function rider_update(p_order_id uuid, p_action text, p_cash numeric default null)
returns void language plpgsql security definer set search_path = localmart, public as $$
declare v_order orders%rowtype;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.rider_id is distinct from auth.uid() then raise exception 'This order is not assigned to you'; end if;
  if p_action = 'picked' then
    if v_order.status not in ('accepted', 'packed') then
      raise exception 'Order cannot be picked up now (it is %)', v_order.status; end if;
    update orders set status = 'out_for_delivery', picked_up_at = now() where id = p_order_id;
  elsif p_action = 'delivered' then
    if v_order.status not in ('accepted', 'packed', 'out_for_delivery') then
      raise exception 'Order cannot be delivered now (it is %)', v_order.status; end if;
    if v_order.status <> 'out_for_delivery' then
      update orders set status = 'out_for_delivery', picked_up_at = coalesce(picked_up_at, now()) where id = p_order_id;
    end if;
    update orders set status = 'delivered', delivered_at = now(),
      cash_collected = coalesce(p_cash, v_order.grand_total), payment_status = 'paid'
    where id = p_order_id;
  else
    raise exception 'Unknown action %', p_action;
  end if;
end $$;

-- 7. Store owner: mark a delivery boy's cash as received. Returns the amount.
create or replace function settle_rider_cash(p_store_id uuid, p_rider_id uuid) returns numeric
language plpgsql security definer set search_path = localmart, public as $$
declare v_sum numeric;
begin
  if not (is_store_member(p_store_id) or is_admin()) then raise exception 'Not allowed'; end if;
  with s as (
    update orders set cash_settled = true
    where store_id = p_store_id and rider_id = p_rider_id and status = 'delivered' and not cash_settled
    returning coalesce(cash_collected, grand_total) as amt)
  select coalesce(sum(amt), 0) into v_sum from s;
  return v_sum;
end $$;

-- 8. Store marking status itself also stamps the times
create or replace function update_order_status(p_order_id uuid, p_status order_status)
returns void language plpgsql security definer set search_path = localmart, public as $$
declare v_order orders%rowtype;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not is_store_member(v_order.store_id) and not is_admin() then raise exception 'Not allowed'; end if;
  if p_status = 'cancelled' then perform cancel_order(p_order_id, 'Cancelled by store'); return; end if;
  if not (
       (v_order.status = 'placed'           and p_status = 'accepted')
    or (v_order.status = 'accepted'         and p_status = 'packed')
    or (v_order.status = 'packed'           and p_status = 'out_for_delivery')
    or (v_order.status = 'out_for_delivery' and p_status = 'delivered')) then
    raise exception 'Cannot move order from % to %', v_order.status, p_status;
  end if;
  update orders set status = p_status,
    picked_up_at = case when p_status = 'out_for_delivery' then now() else picked_up_at end,
    delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
    payment_status = case when p_status = 'delivered' and payment_method = 'cod' then 'paid' else payment_status end
  where id = p_order_id;
end $$;

revoke execute on function store_riders(uuid), store_add_rider(uuid, text), store_remove_rider(uuid, uuid),
  assign_rider(uuid, uuid), rider_update(uuid, text, numeric), settle_rider_cash(uuid, uuid),
  admin_add_store_member(uuid, text, text), admin_store_members() from public, anon;
grant execute on function store_riders(uuid), store_add_rider(uuid, text), store_remove_rider(uuid, uuid),
  assign_rider(uuid, uuid), rider_update(uuid, text, numeric), settle_rider_cash(uuid, uuid),
  admin_add_store_member(uuid, text, text), admin_store_members() to authenticated;


-- =====================================================================
-- LocalMart — shops register themselves at mart.sbnapps.com.
-- New stores start hidden (is_active = false) until the admin switches them Live.
-- =====================================================================

-- Role changes are allowed from trusted server functions, never straight from the app
-- runs as the caller (not security definer) so current_user tells app vs server function
create or replace function guard_profile_role() returns trigger
language plpgsql security invoker set search_path = localmart, public as $$
begin
  if new.role is distinct from old.role and current_user in ('authenticated', 'anon') and not is_admin() then
    raise exception 'Not allowed to change role';
  end if;
  return new;
end $$;

create or replace function register_store(p_name text, p_locality text, p_address text, p_phone text)
returns uuid language plpgsql security definer set search_path = localmart, public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'Please log in first'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Shop name is required'; end if;
  if exists (select 1 from store_members where user_id = v_uid and role in ('owner', 'staff')) then
    raise exception 'Your login already has a store';
  end if;
  insert into stores (name, locality, address, phone, is_open, is_active)
  values (trim(p_name), nullif(trim(p_locality), ''), nullif(trim(p_address), ''), nullif(trim(p_phone), ''), false, false)
  returning id into v_id;
  insert into store_members (store_id, user_id, role) values (v_id, v_uid, 'owner');
  update profiles set role = 'dealer' where id = v_uid and role = 'customer';
  return v_id;
end $$;
revoke execute on function register_store(text, text, text, text) from public, anon;
grant execute on function register_store(text, text, text, text) to authenticated;


-- =====================================================================
-- LocalMart — lets a customer see who is delivering their order.
-- Run after supabase_rider.sql. Safe to run more than once.
-- =====================================================================
create or replace function order_rider(p_order_id uuid)
returns table (full_name text, phone text)
language sql stable security definer set search_path = localmart, public as $$
  select coalesce(p.full_name, 'Delivery partner'), p.phone
  from orders o join profiles p on p.id = o.rider_id
  where o.id = p_order_id
    and (o.customer_id = auth.uid() or is_store_member(o.store_id) or is_admin());
$$;
revoke execute on function order_rider(uuid) from public, anon;
grant execute on function order_rider(uuid) to authenticated;


-- Starter data: categories + Needs Store with a few sample products.
-- Run after schema.sql. Replace sample products with the real ones later
-- (the dealer panel will do this).

insert into categories (name, sort_order) values
  ('Atta, Rice & Dal', 1),
  ('Oil & Ghee', 2),
  ('Masala & Spices', 3),
  ('Dairy & Bread', 4),
  ('Snacks & Biscuits', 5),
  ('Tea & Beverages', 6),
  ('Cleaning & Household', 7),
  ('Personal Care', 8),
  ('Baby Care', 9)
on conflict (name) do nothing;

insert into stores (id, name, description, locality, phone, is_open, is_active,
                    min_order, delivery_fee, free_delivery_above, delivery_eta_minutes)
values ('11111111-1111-1111-1111-111111111111', 'Needs Store',
        'Your neighbourhood departmental store', 'Kreeri', null,
        true, true, 100, 20, 499, 30)
on conflict (id) do nothing;

insert into products (store_id, category_id, name, unit, mrp, price, stock)
select '11111111-1111-1111-1111-111111111111', c.id, p.name, p.unit, p.mrp, p.price, p.stock
from (values
  ('Atta, Rice & Dal',    'Aashirvaad Whole Wheat Atta', '5 kg',   310, 289, 25),
  ('Atta, Rice & Dal',    'Basmati Rice',                '1 kg',   140, 125, 40),
  ('Atta, Rice & Dal',    'Rajma (Kidney Beans)',        '1 kg',   180, 165, null),
  ('Oil & Ghee',          'Mustard Oil',                 '1 L',    185, 170, 30),
  ('Oil & Ghee',          'Desi Ghee',                   '500 ml', 330, 315, 15),
  ('Masala & Spices',     'Turmeric Powder',             '200 g',   60,  55, null),
  ('Masala & Spices',     'Kashmiri Red Chilli Powder',  '200 g',  110,  99, null),
  ('Dairy & Bread',       'Bread (White)',               '400 g',   45,  45, 20),
  ('Snacks & Biscuits',   'Parle-G Biscuits',            '800 g',  100,  95, null),
  ('Tea & Beverages',     'Lipton Green Label Tea',      '500 g',  290, 270, 18),
  ('Cleaning & Household','Surf Excel Detergent',        '1 kg',   145, 138, null),
  ('Personal Care',       'Lifebuoy Soap (pack of 4)',   '4 pc',   150, 139, null)
) as p(cat, name, unit, mrp, price, stock)
join categories c on c.name = p.cat;

-- After the Needs Store owner signs up (phone OTP or email on the dealer
-- panel), link the login to the store:
-- insert into store_members (store_id, user_id, role)
-- values ('11111111-1111-1111-1111-111111111111', '<owner auth user id>', 'owner');
--
-- Make yourself platform admin:
-- update profiles set role = 'admin' where id = '<your auth user id>';

-- existing bms logins get a LocalMart profile too (role customer)
insert into localmart.profiles (id, phone) select id, phone from auth.users on conflict (id) do nothing;
grant all on all tables in schema localmart to anon, authenticated, service_role;
grant all on all sequences in schema localmart to anon, authenticated, service_role;
select (select count(*) from localmart.products) as products, (select count(*) from localmart.stores) as stores,
  (select count(*) from localmart.profiles) as profiles, (select count(*) from pg_proc where pronamespace = 'localmart'::regnamespace) as functions;
