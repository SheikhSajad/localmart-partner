-- =====================================================================
-- LocalMart — additions for the partner (store owner) web panel.
-- Run AFTER schema.sql. Safe to run more than once.
-- =====================================================================

-- Store owners may edit their store, but not approval or commission.
create or replace function guard_store_fields() returns trigger
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
  select m.store_id, u.email::text, m.role
  from store_members m join auth.users u on u.id = m.user_id
  where is_admin();
$$;

revoke execute on function admin_add_store_member(uuid, text, text) from anon;
revoke execute on function admin_store_members() from anon;

-- Faster order lists for the panel
create index if not exists orders_store_status_idx on orders (store_id, status, created_at desc);
