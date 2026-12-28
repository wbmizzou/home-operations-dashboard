-- Deleting a project, property or account removes its rows, but the photos and quote documents
-- stay behind in storage. The daily clean-up (/api/keepalive) asks this function which files
-- nothing points to any more and removes them through the Storage API, which is the only way
-- that deletes the file itself.

-- Files under a day old are left alone: an upload is stored just before its row is saved.
create or replace function public.orphaned_files(p_limit integer default 500)
returns table (bucket_id text, name text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.created_at < now() - interval '1 day'
    and ((o.bucket_id = 'project-photos'
          -- A photo, or the _t.jpg thumbnail beside it.
          and not exists (select 1 from public.project_photos p where p.path = o.name)
          and not exists (select 1 from public.project_photos p where p.path = regexp_replace(o.name, '_t\.jpg$', '.jpg')))
      or (o.bucket_id = 'quote-files'
          and not exists (select 1 from public.project_quotes q where q.file_path = o.name)))
  order by o.created_at
  limit least(greatest(p_limit, 0), 1000);
$$;
revoke execute on function public.orphaned_files(integer) from public, anon, authenticated;
grant execute on function public.orphaned_files(integer) to service_role;

-- The clean-up now runs with the server's own key, so this no longer needs to be open to people who
-- aren't signed in. (Opening "Recently deleted" still runs it for signed-in people.)
revoke execute on function public.purge_deleted_projects() from public, anon;
grant execute on function public.purge_deleted_projects() to authenticated, service_role;

-- Runs only as a database trigger; nobody needs to call it. (Added by Supabase, so it may not exist.)
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

notify pgrst, 'reload schema';
