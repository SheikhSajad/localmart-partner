-- =====================================================================
-- LocalMart — lets a customer see who is delivering their order.
-- Run after supabase_rider.sql. Safe to run more than once.
-- =====================================================================
create or replace function order_rider(p_order_id uuid)
returns table (full_name text, phone text)
language sql stable security definer set search_path = public as $$
  select coalesce(p.full_name, 'Delivery partner'), p.phone
  from orders o join profiles p on p.id = o.rider_id
  where o.id = p_order_id
    and (o.customer_id = auth.uid() or is_store_member(o.store_id) or is_admin());
$$;
revoke execute on function order_rider(uuid) from public, anon;
grant execute on function order_rider(uuid) to authenticated;
