-- Sprint 3 · Clinical media, cloud connectors and the opt-in Clinical Vault.
--
-- Two storage modes:
--   Standard (default) : photos are EXIF-stripped, cropped and anonymised, then stored
--                        as pseudonymised health data in `clinical-media`, readable by
--                        practice members under RLS.
--   Clinical Vault     : opt-in per practice. Photos linked to an identifiable patient
--                        are stored ONLY as AES-256-GCM ciphertext in `clinical-vault`
--                        (no storage policies at all), under a per-patient DEK wrapped
--                        by a per-practice KEK wrapped by a master key held outside the
--                        database. Shredding a patient deletes their wrapped DEK.
--
-- Key material columns are never readable by API roles (column-level grants).

create type public.media_kind as enum ('intraoral', 'extraoral', 'smile', 'radiograph', 'other');

-- ---------------------------------------------------------------------------
-- Vault configuration per practice
-- ---------------------------------------------------------------------------

create table public.practice_vault (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  enabled boolean not null default false,
  wrapped_kek text,
  mk_fingerprint text,
  mk_source text check (mk_source in ('env', 'kms', 'sandbox')),
  enabled_by uuid references auth.users (id),
  enabled_at timestamptz,
  disabled_at timestamptz,
  shredded_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint vault_key_when_enabled check (not enabled or wrapped_kek is not null)
);

create table public.vault_patients (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  ref_hash text not null,
  label text not null check (char_length(label) between 1 and 40),
  wrapped_dek text,
  kek_fingerprint text,
  consent_recorded_at timestamptz,
  consent_recorded_by uuid references auth.users (id),
  consent_note text check (char_length(consent_note) <= 500),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  shredded_at timestamptz,
  shredded_by uuid references auth.users (id),
  constraint dek_until_shredded check ((shredded_at is null) = (wrapped_dek is not null))
);
create unique index vault_patients_ref on public.vault_patients (practice_id, ref_hash) where shredded_at is null;

-- ---------------------------------------------------------------------------
-- Cloud connections (OAuth refresh tokens encrypted by the app)
-- ---------------------------------------------------------------------------

create table public.media_connections (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('dropbox', 'google_drive', 'onedrive')),
  live boolean not null default false,
  account_label text,
  token_ciphertext text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (practice_id, user_id, provider)
);

-- ---------------------------------------------------------------------------
-- Media assets
-- ---------------------------------------------------------------------------

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  source text not null check (source in ('upload', 'dropbox', 'google_drive', 'onedrive', 'icloud', 'adobe', 'sandbox')),
  source_ref_hash text,
  kind public.media_kind not null default 'intraoral',
  title text check (char_length(title) <= 120),
  tags text[] not null default '{}',
  bucket text not null default 'clinical-media' check (bucket in ('clinical-media', 'clinical-vault')),
  vault_patient_id uuid references public.vault_patients (id) on delete restrict,
  original_path text,
  edited_path text,
  thumb_path text,
  width int,
  height int,
  bytes int,
  sha256 text,
  metadata_removed jsonb not null default '{}',
  edit_recipe jsonb not null default '{}',
  anonymisation_status text not null default 'needs_review'
    check (anonymisation_status in ('needs_review', 'confirmed', 'identifiable')),
  anonymised_by uuid references auth.users (id),
  anonymised_at timestamptz,
  face_check jsonb,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed', 'shredded')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint vault_assets_have_patient check ((bucket = 'clinical-vault') = (vault_patient_id is not null)),
  constraint identifiable_only_in_vault check (anonymisation_status <> 'identifiable' or bucket = 'clinical-vault')
);
create index media_assets_practice on public.media_assets (practice_id, created_at desc) where deleted_at is null;
create unique index media_assets_dedupe on public.media_assets (practice_id, sha256) where deleted_at is null and sha256 is not null;

create trigger media_assets_updated before update on public.media_assets
  for each row execute function private.set_updated_at();
create trigger media_connections_updated before update on public.media_connections
  for each row execute function private.set_updated_at();
create trigger practice_vault_updated before update on public.practice_vault
  for each row execute function private.set_updated_at();

create trigger media_assets_audit after insert or update or delete on public.media_assets
  for each row execute function audit.capture();
create trigger vault_patients_audit after insert or update or delete on public.vault_patients
  for each row execute function audit.capture();
create trigger practice_vault_audit after insert or update or delete on public.practice_vault
  for each row execute function audit.capture();
create trigger media_connections_audit after insert or update or delete on public.media_connections
  for each row execute function audit.capture();

-- ---------------------------------------------------------------------------
-- RLS + column grants
-- ---------------------------------------------------------------------------

alter table public.practice_vault enable row level security;
alter table public.vault_patients enable row level security;
alter table public.media_connections enable row level security;
alter table public.media_assets enable row level security;

revoke all on public.practice_vault, public.vault_patients, public.media_connections, public.media_assets from anon, authenticated;

grant select (practice_id, enabled, mk_source, enabled_at, disabled_at, shredded_at) on public.practice_vault to authenticated;
create policy "vault settings: members read" on public.practice_vault for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

-- Vault patients: clinical roles only; wrapped keys never selectable.
grant select (id, practice_id, label, consent_recorded_at, created_at, shredded_at) on public.vault_patients to authenticated;
create policy "vault patients: clinical roles read" on public.vault_patients for select to authenticated
  using (private.has_role(practice_id, array['owner', 'clinician']::public.practice_role[]));

-- Connections: each user sees their own; tokens never selectable.
grant select (id, practice_id, user_id, provider, live, account_label, created_at) on public.media_connections to authenticated;
create policy "connections: own" on public.media_connections for select to authenticated
  using (user_id = auth.uid() and private.is_member(practice_id));
grant delete on public.media_connections to authenticated;
create policy "connections: own delete" on public.media_connections for delete to authenticated
  using (user_id = auth.uid());

-- Assets: standard assets visible to all members; vault assets to clinical roles only.
grant select on public.media_assets to authenticated;
create policy "media: members read standard" on public.media_assets for select to authenticated
  using (
    deleted_at is null
    and (
      (bucket = 'clinical-media' and private.is_member(practice_id))
      or (bucket = 'clinical-vault' and private.has_role(practice_id, array['owner', 'clinician']::public.practice_role[]))
    )
  );
grant update (title, tags, kind) on public.media_assets to authenticated;
create policy "media: clinical roles label" on public.media_assets for update to authenticated
  using (deleted_at is null and private.has_role(practice_id, array['owner', 'clinician']::public.practice_role[]))
  with check (private.has_role(practice_id, array['owner', 'clinician']::public.practice_role[]));

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- A clinician confirms that an edited standard photo shows no identifying features.
create or replace function public.confirm_anonymisation(p_asset_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_practice uuid;
begin
  select practice_id into v_practice from public.media_assets
   where id = p_asset_id and deleted_at is null and bucket = 'clinical-media' and status = 'ready';
  if v_practice is null then
    raise exception 'asset not found' using errcode = 'P0002';
  end if;
  if not private.has_role(v_practice, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'only owners and clinicians can confirm anonymisation' using errcode = '42501';
  end if;
  update public.media_assets
     set anonymisation_status = 'confirmed', anonymised_by = auth.uid(), anonymised_at = now()
   where id = p_asset_id;
end;
$$;
revoke all on function public.confirm_anonymisation(uuid) from public, anon;
grant execute on function public.confirm_anonymisation(uuid) to authenticated;

-- Crypto-shred one patient: destroy the wrapped DEK and retire their assets.
-- Returns the storage paths the server must then remove (ciphertext is already unreadable).
create or replace function public.shred_vault_patient(p_patient_id uuid)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_practice uuid;
  v_paths text[];
begin
  select practice_id into v_practice from public.vault_patients where id = p_patient_id and shredded_at is null;
  if v_practice is null then
    raise exception 'patient not found or already shredded' using errcode = 'P0002';
  end if;
  if not (private.has_role(v_practice, array['owner']::public.practice_role[]) or auth.role() = 'service_role') then
    raise exception 'only practice owners can shred vault records' using errcode = '42501';
  end if;

  select coalesce(array_agg(p), '{}') into v_paths
    from public.media_assets a, unnest(array[a.original_path, a.edited_path, a.thumb_path]) p
   where a.vault_patient_id = p_patient_id and p is not null;

  update public.media_assets
     set status = 'shredded', original_path = null, edited_path = null, thumb_path = null, sha256 = null,
         deleted_at = coalesce(deleted_at, now())
   where vault_patient_id = p_patient_id;

  update public.vault_patients
     set wrapped_dek = null, kek_fingerprint = null, shredded_at = now(), shredded_by = auth.uid(),
         label = 'shredded'
   where id = p_patient_id;
  return v_paths;
end;
$$;
revoke all on function public.shred_vault_patient(uuid) from public, anon;
grant execute on function public.shred_vault_patient(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('clinical-inbox', 'clinical-inbox', false, 31457280,
    array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff']),
  ('clinical-media', 'clinical-media', false, 31457280, array['image/jpeg', 'image/png']),
  ('clinical-vault', 'clinical-vault', false, 52428800, array['application/octet-stream'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Inbox: clinical roles drop raw files at {practice_id}/...; nobody reads them back
-- through the API. The server sanitises, writes clinical-media/vault, then deletes the original.
create policy "clinical inbox: clinical roles upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'clinical-inbox'
    and private.has_role(private.try_uuid((storage.foldername(name))[1]), array['owner', 'clinician']::public.practice_role[])
  );

-- Sanitised standard media: members may read (signed URLs); only the server writes.
create policy "clinical media: members read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'clinical-media'
    and private.is_member(private.try_uuid((storage.foldername(name))[1]))
  );

-- clinical-vault: intentionally no policies (service role only, ciphertext only).
