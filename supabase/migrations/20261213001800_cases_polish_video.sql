-- Idempotent: safe to re-run (IF NOT EXISTS / DROP IF EXISTS guards throughout).
-- Sprint 8 · Phase 3: classification, before/after pairing, polish derivatives, video.

-- ---------------------------------------------------------------------------
-- What each ingested file contributed to classification and pairing
-- ---------------------------------------------------------------------------

alter table public.ingestion_jobs
  -- Read from EXIF before it is stripped; the only metadata value we keep.
  add column if not exists captured_at timestamptz,
  add column if not exists stage text check (stage in ('before', 'after', 'progress', 'other')),
  -- Digits of a case number written in the name ("Case 12" → case-12); never the name itself.
  add column if not exists case_ref text check (case_ref ~ '^case-\d{1,6}$'),
  add column if not exists classified_type text check (classified_type in ('bonding', 'full_arch', 'invisalign', 'hygiene', 'team_lifestyle', 'unclassified')),
  add column if not exists classified_by text check (classified_by in ('vision', 'name')),
  add column if not exists classification_confidence numeric(4, 3) check (classification_confidence between 0 and 1),
  add column if not exists faces_visible boolean,
  -- What the file/folder name suggested, computed at listing (the name itself is discarded).
  add column if not exists name_case_type text check (name_case_type in ('bonding', 'full_arch', 'invisalign', 'hygiene', 'team_lifestyle', 'unclassified')),
  add column if not exists name_confidence numeric(4, 3) check (name_confidence between 0 and 1);

grant select (name_case_type, name_confidence, captured_at, stage, case_ref, classified_type, classified_by, classification_confidence, faces_visible)
  on public.ingestion_jobs to authenticated;

alter table public.clinical_cases
  add column if not exists case_ref text check (case_ref ~ '^case-\d{1,6}$'),
  add column if not exists pairing_method text check (pairing_method in ('labels', 'capture_time', 'labels+capture_time', 'none')),
  add column if not exists last_photo_at timestamptz;

-- ---------------------------------------------------------------------------
-- Polished derivatives. The scrubbed baseline (media_assets.original_path) is never modified.
-- ---------------------------------------------------------------------------

create table if not exists public.media_derivatives (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  asset_id uuid not null references public.media_assets (id) on delete cascade,
  kind text not null check (kind in ('polished', 'framed')),
  storage_path text not null check (char_length(storage_path) <= 500),
  width int check (width > 0),
  height int check (height > 0),
  bytes int check (bytes > 0),
  recipe jsonb not null,
  superseded_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists media_derivatives_current on public.media_derivatives (asset_id, kind) where superseded_at is null;
create index if not exists media_derivatives_practice on public.media_derivatives (practice_id, created_at desc);

-- A locked (before/after) photo may only have derivatives made in locked mode: framing, no tone.
create or replace function private.check_derivative_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.media_assets a where a.id = new.asset_id and a.practice_id = new.practice_id) then
    raise exception 'Asset belongs to another practice' using errcode = 'check_violation';
  end if;
  if new.superseded_at is null
     and exists (select 1 from public.media_assets a where a.id = new.asset_id and a.clinical_lock)
     and coalesce((new.recipe ->> 'locked')::boolean, false) is not true then
    raise exception 'Clinical before/after photos can only be framed, never tone-corrected' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists media_derivatives_lock on public.media_derivatives;
create trigger media_derivatives_lock before insert or update on public.media_derivatives
  for each row execute function private.check_derivative_lock();

-- When a photo becomes before/after evidence, any earlier tone-corrected derivative is retired.
create or replace function private.retire_unlocked_derivatives()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.clinical_lock and not old.clinical_lock then
    update public.media_derivatives
       set superseded_at = now()
     where asset_id = new.id and superseded_at is null and coalesce((recipe ->> 'locked')::boolean, false) is not true;
  end if;
  -- Derivatives are made from the edited (cropped/redacted) photo: any edit makes them stale.
  if new.edit_recipe is distinct from old.edit_recipe then
    update public.media_derivatives set superseded_at = now() where asset_id = new.id and superseded_at is null;
  end if;
  return null;
end;
$$;
drop trigger if exists media_assets_retire_derivatives on public.media_assets;
create trigger media_assets_retire_derivatives after update of clinical_lock, edit_recipe on public.media_assets
  for each row execute function private.retire_unlocked_derivatives();

-- ---------------------------------------------------------------------------
-- Videos (short clips). Audio is always removed; metadata always stripped.
-- ---------------------------------------------------------------------------

create table if not exists public.media_videos (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  job_id uuid unique references public.ingestion_jobs (id) on delete set null,
  case_id uuid references public.clinical_cases (id) on delete set null,
  poster_asset_id uuid references public.media_assets (id) on delete set null,
  baseline_path text check (char_length(baseline_path) <= 500),
  vertical_path text check (char_length(vertical_path) <= 500),
  duration_s numeric(7, 2) check (duration_s >= 0),
  width int,
  height int,
  bytes bigint check (bytes >= 0),
  audio_removed boolean not null default true check (audio_removed),
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists media_videos_practice on public.media_videos (practice_id, created_at desc);
drop trigger if exists media_videos_updated on public.media_videos;
create trigger media_videos_updated before update on public.media_videos for each row execute function private.set_updated_at();
drop trigger if exists media_videos_audit on public.media_videos;
create trigger media_videos_audit after insert or update or delete on public.media_videos for each row execute function audit.capture();
drop trigger if exists media_derivatives_audit on public.media_derivatives;
create trigger media_derivatives_audit after insert or update or delete on public.media_derivatives for each row execute function audit.capture();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clinical-video', 'clinical-video', false, 314572800, array['video/mp4', 'image/jpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.media_derivatives enable row level security;
alter table public.media_videos enable row level security;
revoke all on public.media_derivatives, public.media_videos from anon, authenticated;
grant select on public.media_derivatives, public.media_videos to authenticated;
drop policy if exists "derivatives: members and founder read" on public.media_derivatives;
create policy "derivatives: members and founder read" on public.media_derivatives for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());
drop policy if exists "videos: members and founder read" on public.media_videos;
create policy "videos: members and founder read" on public.media_videos for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

-- ---------------------------------------------------------------------------
-- Consent attestation from the app: a clinician confirms written consent for one case.
-- ---------------------------------------------------------------------------

create or replace function public.attest_case_consent(p_case_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  select id, practice_id, status into c from public.clinical_cases where id = p_case_id;
  if c.id is null or not private.has_role(c.practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'Only a clinician or owner of this practice can confirm consent' using errcode = '42501';
  end if;
  update public.clinical_cases
     set consent_attested_by = (select auth.uid()),
         status = case when status = 'needs_consent' then 'ready' else status end
   where id = p_case_id;
  return (select status from public.clinical_cases where id = p_case_id);
end;
$$;
revoke all on function public.attest_case_consent(uuid) from public, anon;
grant execute on function public.attest_case_consent(uuid) to authenticated;

-- Feed view gains classification columns.
create or replace view public.ingestion_feed
with (security_invoker = true)
as
select j.id, j.created_at, j.updated_at, j.finished_at, j.status, j.attempts, j.error, j.trigger, j.provider,
       j.media_type, j.capture_source, j.size_bytes, j.hint_category, j.enhancement_status, j.deferred_reason,
       j.asset_id, j.case_id, j.practice_id, p.name as practice_name, j.mapping_id, m.folder_name,
       left(j.remote_ref_hash, 8) as ref_short,
       j.classified_type, j.classified_by, j.classification_confidence, j.stage, c.status as case_status, c.consent_status
from public.ingestion_jobs j
join public.practices p on p.id = j.practice_id
left join public.folder_mappings m on m.id = j.mapping_id
left join public.clinical_cases c on c.id = j.case_id;

revoke all on public.ingestion_feed from anon, authenticated;
