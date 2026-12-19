-- Several properties per person: a main house, a vacation home, a rental. Each property is
-- its own household (members, invite code, categories, statuses, priorities), and a person
-- can now belong to more than one. One of them is "active" at a time: current_household_id()
-- returns it, so every existing row-level rule keeps working unchanged and only ever shows
-- the active property.

-- ------------------------------------------------------------ memberships
alter table public.household_members drop constraint if exists household_members_user_id_key;
create index if not exists household_members_user_idx on public.household_members (user_id, joined_at);

-- Which property each person is looking at. Written only through switch_household().
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active_household_id uuid references public.households (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.user_preferences enable row level security;
revoke all on public.user_preferences from anon, authenticated;

-- The active property; falls back to the one joined first when none is chosen (or it's gone).
create or replace function public.current_household_id()
returns uuid language sql stable security definer set search_path = public as $$
  select m.household_id from public.household_members m
  where m.user_id = auth.uid()
  order by (m.household_id = (select p.active_household_id from public.user_preferences p where p.user_id = auth.uid())) is true desc,
           m.joined_at, m.household_id
  limit 1;
$$;

-- Owner of the active property, and your name there.
create or replace function public.is_household_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.household_members
                 where user_id = auth.uid() and household_id = public.current_household_id() and role = 'owner');
$$;
create or replace function public.current_owner()
returns text language sql stable security definer set search_path = public as $$
  select display_name from public.household_members where user_id = auth.uid() and household_id = public.current_household_id();
$$;

-- Members may only rename themselves, and only in the active property.
drop policy if exists edit_own_name on public.household_members;
create policy edit_own_name on public.household_members for update to authenticated
  using (user_id = auth.uid() and household_id = public.current_household_id())
  with check (user_id = auth.uid() and household_id = public.current_household_id());

-- ------------------------------------------------------------ switching
-- Every property you belong to, for the switcher. Names only, nothing inside them.
create or replace function public.my_households()
returns table (id uuid, name text, hero text, role text, active boolean)
language sql stable security definer set search_path = public as $$
  select h.id, h.name, h.hero, m.role, h.id = public.current_household_id()
  from public.household_members m join public.households h on h.id = m.household_id
  where m.user_id = auth.uid() and public.mfa_satisfied()
  order by m.joined_at, h.id;
$$;

create or replace function public.switch_household(p_household_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.household_members where user_id = auth.uid() and household_id = p_household_id) then
    raise exception 'You aren''t a member of that household';
  end if;
  insert into public.user_preferences (user_id, active_household_id, updated_at) values (auth.uid(), p_household_id, now())
  on conflict (user_id) do update set active_household_id = excluded.active_household_id, updated_at = now();
  return p_household_id;
end;
$$;

-- ------------------------------------------------------------ joining and starting
-- Start a property. Your first one comes from the welcome step; later ones from "Add a property".
create or replace function public.create_household(p_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.mfa_satisfied() then raise exception 'Two-step verification required'; end if;
  if (select count(*) from public.household_members where user_id = auth.uid()) >= 10 then
    raise exception 'You can be in up to 10 households';
  end if;
  insert into public.households (name, created_by) values (trim(p_name), auth.uid()) returning id into hh;
  insert into public.household_members (household_id, user_id, display_name, role) values (hh, auth.uid(), trim(p_display_name), 'owner');
  insert into public.priority_levels (household_id, level, label, focus) values
    (hh, 1, 'P1', 'Urgent'), (hh, 2, 'P2', 'High'), (hh, 3, 'P3', 'Medium'), (hh, 4, 'P4', 'Low'), (hh, 5, 'P5', 'Someday');
  perform public.switch_household(hh);
  return hh;
end;
$$;

create or replace function public.join_household(p_code text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hh uuid; fails int;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.mfa_satisfied() then raise exception 'Two-step verification required'; end if;
  if (select count(*) from public.household_members where user_id = auth.uid()) >= 10 then
    raise exception 'You can be in up to 10 households';
  end if;
  select count(*) into fails from public.invite_attempts where user_id = auth.uid() and attempted_at > now() - interval '1 hour';
  if fails >= 10 then raise exception 'Too many tries. Wait an hour, or ask for a fresh invite link.'; end if;

  select id into hh from public.households
  where invite_code = public.normalize_invite_code(p_code) and invite_expires_at > now();
  if hh is null then
    insert into public.invite_attempts (user_id) values (auth.uid());
    return null;
  end if;
  if exists (select 1 from public.household_members where household_id = hh and user_id = auth.uid()) then
    raise exception 'You''re already in that household';
  end if;

  insert into public.household_members (household_id, user_id, display_name) values (hh, auth.uid(), trim(p_display_name));
  delete from public.invite_attempts where user_id = auth.uid();
  -- Single use: the next person needs a fresh code, so a leaked link can't be reused.
  perform set_config('app.code_used', '1', true); -- logged as "joined", not as a new code
  update public.households set invite_code = public.new_invite_code(), invite_expires_at = now() + interval '14 days' where id = hh;
  perform public.switch_household(hh);
  return hh;
end;
$$;

-- ------------------------------------------------------------ leaving
-- Leave the active property (only while you belong to another one; otherwise delete your
-- account). The last member leaving deletes the property; a departing owner hands over to
-- the longest-standing member.
create or replace function public.leave_household()
returns void language plpgsql security definer set search_path = public as $$
declare hh uuid := public.current_household_id();
begin
  if auth.uid() is null or hh is null then raise exception 'Not signed in'; end if;
  if not public.mfa_satisfied() then raise exception 'Two-step verification required'; end if;
  if (select count(*) from public.household_members where user_id = auth.uid()) < 2 then
    raise exception 'This is your only household. To leave it, delete your account in Settings.';
  end if;
  delete from public.household_members where user_id = auth.uid() and household_id = hh;
  if not exists (select 1 from public.household_members where household_id = hh) then
    delete from public.households where id = hh;
    delete from public.audit_log where household_id = hh;
  elsif not exists (select 1 from public.household_members where household_id = hh and role = 'owner') then
    update public.household_members set role = 'owner'
    where household_id = hh and user_id = (select user_id from public.household_members where household_id = hh order by joined_at limit 1);
  end if;
  update public.user_preferences set active_household_id = null, updated_at = now() where user_id = auth.uid();
end;
$$;

-- Deleting your account leaves every property you're in, with the same rules as above.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
declare hh uuid; homes uuid[];
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not public.mfa_satisfied() then raise exception 'Two-step verification required'; end if;
  select array_agg(household_id) into homes from public.household_members where user_id = auth.uid();
  delete from public.household_members where user_id = auth.uid();
  foreach hh in array coalesce(homes, '{}'::uuid[]) loop
    if not exists (select 1 from public.household_members where household_id = hh) then
      delete from public.households where id = hh;
      delete from public.audit_log where household_id = hh;
    elsif not exists (select 1 from public.household_members where household_id = hh and role = 'owner') then
      update public.household_members set role = 'owner'
      where household_id = hh and user_id = (select user_id from public.household_members where household_id = hh order by joined_at limit 1);
    end if;
  end loop;
  delete from auth.users where id = auth.uid();
end;
$$;

-- ------------------------------------------------------------ activity log
-- Same as before, except the actor's name comes from the household the change happened in
-- (someone in two households has a membership row in each).
create or replace function public.log_activity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  hh uuid := coalesce((case when tg_op = 'DELETE' then null else to_jsonb(new) end) ->> (case when tg_table_name = 'households' then 'id' else 'household_id' end),
                      to_jsonb(old) ->> (case when tg_table_name = 'households' then 'id' else 'household_id' end))::uuid;
  who text := coalesce((select display_name from public.household_members where user_id = auth.uid() and household_id = hh),
                       case when auth.uid() is null then 'Automatic cleanup' else 'Someone' end);
  act text; det text;
begin
  -- Skip when the whole household is being deleted (cascade).
  if not exists (select 1 from public.households where id = hh) then return null; end if;

  if tg_table_name = 'household_members' then
    if tg_op = 'INSERT' then act := 'joined'; det := new.display_name; who := new.display_name;
    elsif tg_op = 'DELETE' then
      act := case when old.user_id = auth.uid() then 'left' else 'removed member' end; det := old.display_name;
      if old.user_id = auth.uid() then who := old.display_name; end if;
    elsif new.role is distinct from old.role then act := 'became owner'; det := new.display_name; who := new.display_name;
    end if;
  elsif tg_table_name = 'households' then
    if new.name is distinct from old.name then act := 'renamed household'; det := old.name || ' → ' || new.name;
    elsif new.invite_code is distinct from old.invite_code and coalesce(current_setting('app.code_used', true), '') <> '1' then
      act := 'new invite code';
    end if;
  elsif tg_table_name = 'projects' then
    if tg_op = 'DELETE' then act := 'deleted project forever'; det := old.title;
    elsif new.deleted_at is not null and old.deleted_at is null then act := 'deleted project'; det := new.title;
    elsif new.deleted_at is null and old.deleted_at is not null then act := 'restored project'; det := new.title;
    end if;
  end if;

  if act is not null then
    insert into public.audit_log (household_id, actor, actor_name, action, detail) values (hh, auth.uid(), who, act, det);
  end if;
  return null;
end;
$$;

-- ------------------------------------------------------------ grants
revoke execute on function public.my_households(), public.switch_household(uuid), public.leave_household() from public, anon;
grant execute on function public.my_households(), public.switch_household(uuid), public.leave_household() to authenticated;
revoke execute on function public.log_activity() from public, anon, authenticated;

notify pgrst, 'reload schema';
