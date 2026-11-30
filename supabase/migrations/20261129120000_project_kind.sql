-- Separate upkeep (maintenance and repairs, recurring or one-time) from improvements
-- (one-off projects that add value). Only improvements count toward "Invested in the cottage".
-- Additive with a default: older app versions keep working and create improvements.
alter table public.projects add column if not exists kind text not null default 'improvement';
alter table public.projects drop constraint if exists projects_kind_check;
alter table public.projects add constraint projects_kind_check check (kind in ('improvement', 'upkeep'));

-- Anything that repeats is upkeep, whichever path wrote it (form, bulk edit, older app versions).
create or replace function public.projects_recurring_is_upkeep()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'Recurring' or new.recurrence is not null or new.recurrence_months is not null then
    new.kind := 'upkeep';
  end if;
  return new;
end;
$$;
drop trigger if exists projects_recurring_is_upkeep on public.projects;
create trigger projects_recurring_is_upkeep before insert or update on public.projects
  for each row execute function public.projects_recurring_is_upkeep();

-- Existing recurring work becomes upkeep; everything else stays an improvement until retagged.
update public.projects set kind = 'upkeep'
where kind <> 'upkeep' and (status = 'Recurring' or recurrence is not null or recurrence_months is not null);

create index if not exists projects_kind_idx on public.projects (kind);
