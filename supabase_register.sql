-- =====================================================================
-- LocalMart — shops register themselves at mart.sbnapps.com.
-- New stores start hidden (is_active = false) until the admin switches them Live.
-- =====================================================================

-- Role changes are allowed from trusted server functions, never straight from the app
-- runs as the caller (not security definer) so current_user tells app vs server function
create or replace function guard_profile_role() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.role is distinct from old.role and current_user in ('authenticated', 'anon') and not is_admin() then
    raise exception 'Not allowed to change role';
  end if;
  return new;
end $$;

create or replace function register_store(p_name text, p_locality text, p_address text, p_phone text)
returns uuid language plpgsql security definer set search_path = public as $$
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
