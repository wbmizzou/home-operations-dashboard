-- Contractor quotes on a project: compare several bids side by side, and mark the one you
-- went with. At most one accepted quote per project; the app copies its amount into the
-- project's "Quoted $" so totals and budgets keep working as before.

create table if not exists public.project_quotes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default public.current_household_id() references public.households (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  contractor text not null check (length(trim(contractor)) between 1 and 80),
  amount numeric(12,2) check (amount is null or amount >= 0),
  quoted_on date,
  notes text check (notes is null or length(notes) <= 500),
  accepted boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists project_quotes_project_idx on public.project_quotes (project_id, created_at);
create unique index if not exists project_quotes_one_accepted on public.project_quotes (project_id) where accepted;
alter table public.project_quotes enable row level security;

drop trigger if exists project_quotes_stamp_created_by on public.project_quotes;
create trigger project_quotes_stamp_created_by before insert or update on public.project_quotes
  for each row execute function public.stamp_created_by();

drop policy if exists household_select on public.project_quotes;
create policy household_select on public.project_quotes for select to authenticated
  using (household_id = public.current_household_id());
-- The project must be the household's own.
drop policy if exists household_insert on public.project_quotes;
create policy household_insert on public.project_quotes for insert to authenticated
  with check (household_id = public.current_household_id()
    and exists (select 1 from public.projects p where p.id = project_id and p.household_id = public.current_household_id()));
-- A quote can be edited but never moved to another project or household.
drop policy if exists household_update on public.project_quotes;
create policy household_update on public.project_quotes for update to authenticated
  using (household_id = public.current_household_id()) with check (household_id = public.current_household_id());
revoke update on public.project_quotes from authenticated;
grant update (contractor, amount, quoted_on, notes, accepted) on public.project_quotes to authenticated;
drop policy if exists household_delete on public.project_quotes;
create policy household_delete on public.project_quotes for delete to authenticated
  using (household_id = public.current_household_id());
drop policy if exists require_mfa on public.project_quotes;
create policy require_mfa on public.project_quotes as restrictive for all to authenticated
  using (public.mfa_satisfied()) with check (public.mfa_satisfied());
revoke truncate, references, trigger on public.project_quotes from anon, authenticated;
revoke all on public.project_quotes from anon;

notify pgrst, 'reload schema';
