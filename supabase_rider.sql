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
language sql stable security definer set search_path = public as $$
  select exists (select 1 from store_members
                 where store_id = p_store and user_id = auth.uid() and role in ('owner', 'staff'));
$$;
create or replace function is_store_rider(p_store uuid) returns boolean
language sql stable security definer set search_path = public as $$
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
drop policy if exists "product images member write" on storage.objects;
create policy "product images member write" on storage.objects for all
  using (bucket_id = 'product-images' and exists (
    select 1 from store_members m where m.user_id = auth.uid() and m.role in ('owner', 'staff')
      and m.store_id::text = (storage.foldername(name))[1]))
  with check (bucket_id = 'product-images' and exists (
    select 1 from store_members m where m.user_id = auth.uid() and m.role in ('owner', 'staff')
      and m.store_id::text = (storage.foldername(name))[1]));

-- 4. Store owner: list / add / remove delivery boys
create or replace function store_riders(p_store_id uuid)
returns table (user_id uuid, email text, full_name text, phone text)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, p.full_name, p.phone
  from store_members m join auth.users u on u.id = m.user_id
  left join profiles p on p.id = m.user_id
  where m.store_id = p_store_id and m.role = 'rider'
    and (is_store_member(p_store_id) or is_admin());
$$;

create or replace function store_add_rider(p_store_id uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
begin
  if not (is_store_member(p_store_id) or is_admin()) then raise exception 'Not allowed'; end if;
  delete from store_members where store_id = p_store_id and user_id = p_user_id and role = 'rider';
end $$;

-- 5. Store owner: assign an order to a delivery boy (null = unassign)
create or replace function assign_rider(p_order_id uuid, p_rider_id uuid) returns void
language plpgsql security definer set search_path = public as $$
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
returns void language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
returns void language plpgsql security definer set search_path = public as $$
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
