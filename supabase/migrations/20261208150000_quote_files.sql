-- One attached document per quote (the contractor's PDF, or a photo of a paper quote).
-- Files live in a private bucket under <household_id>/<project_id>/<quote_id>/<file>,
-- so each household can only reach its own.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quote-files', 'quote-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'];

alter table public.project_quotes add column if not exists file_path text unique;
alter table public.project_quotes add column if not exists file_name text check (file_name is null or length(file_name) <= 200);

-- The file must sit in this quote's own folder, inside the household's folder.
drop policy if exists household_insert on public.project_quotes;
create policy household_insert on public.project_quotes for insert to authenticated
  with check (household_id = public.current_household_id()
    and exists (select 1 from public.projects p where p.id = project_id and p.household_id = public.current_household_id())
    and file_path is null);
drop policy if exists household_update on public.project_quotes;
create policy household_update on public.project_quotes for update to authenticated
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id()
    and (file_path is null or file_path like household_id::text || '/' || project_id::text || '/' || id::text || '/%'));
grant update (file_path, file_name) on public.project_quotes to authenticated;

-- Storage: read, upload and delete only inside your own household's folder (no overwriting).
drop policy if exists "quote files: read own household" on storage.objects;
create policy "quote files: read own household" on storage.objects for select to authenticated
  using (bucket_id = 'quote-files' and (storage.foldername(name))[1] = public.current_household_id()::text and public.mfa_satisfied());
drop policy if exists "quote files: upload to own household" on storage.objects;
create policy "quote files: upload to own household" on storage.objects for insert to authenticated
  with check (bucket_id = 'quote-files' and (storage.foldername(name))[1] = public.current_household_id()::text and public.mfa_satisfied());
drop policy if exists "quote files: delete own household" on storage.objects;
create policy "quote files: delete own household" on storage.objects for delete to authenticated
  using (bucket_id = 'quote-files' and (storage.foldername(name))[1] = public.current_household_id()::text and public.mfa_satisfied());

notify pgrst, 'reload schema';
