-- Sprint 5 · Rendered images handed to the social publisher via short-lived signed URLs.
-- No storage policies: service role only. Contains only approved, anonymised content.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('published-media', 'published-media', false, 20971520, array['image/png', 'image/jpeg', 'video/mp4'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
