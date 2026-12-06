-- Sprint 1 · Migration 7/7
-- Storage buckets.
--
--   kb-source     : your UCL source files. Private, NO policies -> service_role only.
--                   Uploads use one-time signed upload URLs issued by the server
--                   after a super-admin check.
--   brand-assets  : practice logos and brand guidelines (used from Sprint 2).
--                   Path convention: {practice_id}/{filename}

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'kb-source', 'kb-source', false, 52428800,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'text/markdown'
    ]
  ),
  (
    'brand-assets', 'brand-assets', false, 10485760,
    array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'application/pdf']
  )
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "brand assets: members read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'brand-assets'
    and private.is_member(private.try_uuid((storage.foldername(name))[1]))
  );

create policy "brand assets: owners and marketing upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'brand-assets'
    and private.has_role(private.try_uuid((storage.foldername(name))[1]), array['owner', 'marketing']::public.practice_role[])
  );

create policy "brand assets: owners and marketing replace"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'brand-assets'
    and private.has_role(private.try_uuid((storage.foldername(name))[1]), array['owner', 'marketing']::public.practice_role[])
  );

create policy "brand assets: owners and marketing delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'brand-assets'
    and private.has_role(private.try_uuid((storage.foldername(name))[1]), array['owner', 'marketing']::public.practice_role[])
  );
