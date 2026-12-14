-- In-app photo and video editing.
-- * "styled" derivatives (filters/looks made in the browser) and "ai_edit" derivatives (AI image edits)
--   are allowed only on non-clinical photos: never a locked/case photo, never a vault photo, never a
--   clinical kind (intraoral, extraoral, smile, radiograph). Clinical photos stay crop/rotate/flip only.
-- * generated_media holds AI videos (Runway) and voiceovers (ElevenLabs).
-- * ai_usage meters paid AI calls against each plan's monthly allowance.

alter table public.media_derivatives drop constraint if exists media_derivatives_kind_check;
alter table public.media_derivatives add constraint media_derivatives_kind_check check (kind in ('polished', 'framed', 'styled', 'ai_edit'));

create or replace function private.asset_restylable(p_asset_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.media_assets a
     where a.id = p_asset_id
       and a.deleted_at is null
       and a.bucket = 'clinical-media'
       and a.vault_patient_id is null
       and not a.clinical_lock
       and (a.illustrative or a.kind = 'other')
       and not exists (
         select 1 from public.clinical_cases c
          where c.is_clinical and a.id = any (c.before_asset_ids || c.after_asset_ids || c.other_asset_ids)
       )
  );
$$;
revoke all on function private.asset_restylable(uuid) from public;

create or replace function private.check_restyle()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('styled', 'ai_edit') and new.superseded_at is null and not private.asset_restylable(new.asset_id) then
    raise exception 'Clinical photos can only be cropped, rotated or flipped. Filters and AI edits are for team, practice and library photos.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger media_derivatives_restyle before insert or update on public.media_derivatives
  for each row execute function private.check_restyle();

-- If a photo later joins a clinical case or is locked, its looks and AI edits are retired at once.
create or replace function private.retire_restyles()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.media_derivatives d
     set superseded_at = now()
   where d.kind in ('styled', 'ai_edit') and d.superseded_at is null
     and d.asset_id = any (coalesce(new.before_asset_ids, '{}') || coalesce(new.after_asset_ids, '{}') || coalesce(new.other_asset_ids, '{}'))
     and new.is_clinical;
  return null;
end $$;
create trigger clinical_cases_retire_restyles after insert or update of before_asset_ids, after_asset_ids, other_asset_ids, is_clinical on public.clinical_cases
  for each row execute function private.retire_restyles();

create or replace function private.retire_restyles_on_lock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.clinical_lock and not old.clinical_lock then
    update public.media_derivatives set superseded_at = now() where asset_id = new.id and kind in ('styled', 'ai_edit') and superseded_at is null;
  end if;
  return null;
end $$;
create trigger media_assets_retire_restyles after update of clinical_lock on public.media_assets
  for each row execute function private.retire_restyles_on_lock();

-- AI usage ledger (service role writes; members read their own practice's).
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  kind text not null check (kind in ('image_edit', 'image_gen', 'video_gen', 'voiceover')),
  provider text not null check (provider in ('ai_gateway', 'runway', 'elevenlabs')),
  units int not null default 1 check (units > 0),
  actor uuid references auth.users (id) on delete set null,
  ref text,
  created_at timestamptz not null default now()
);
create index ai_usage_practice_month on public.ai_usage (practice_id, kind, created_at desc);
alter table public.ai_usage enable row level security;
grant select on public.ai_usage to authenticated;
create policy "ai usage: members read" on public.ai_usage for select to authenticated using (private.is_member(practice_id) or private.is_platform_admin());

-- Generated videos and voiceovers.
create table public.generated_media (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  kind text not null check (kind in ('video', 'audio')),
  provider text not null check (provider in ('runway', 'elevenlabs')),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  provider_task_id text,
  storage_path text check (char_length(storage_path) <= 500),
  from_asset_id uuid references public.media_assets (id) on delete set null,
  prompt text check (char_length(prompt) <= 2000),
  error text,
  seconds numeric(6, 1),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index generated_media_practice on public.generated_media (practice_id, created_at desc);
alter table public.generated_media enable row level security;
grant select on public.generated_media to authenticated;
create policy "generated media: members read" on public.generated_media for select to authenticated using (private.is_member(practice_id) or private.is_platform_admin());

-- A generated video may only start from a restylable (non-clinical) photo.
create or replace function private.check_generated_source()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.from_asset_id is not null and tg_op = 'INSERT' and not private.asset_restylable(new.from_asset_id) then
    raise exception 'Clinical photos can''t be animated. Use a team, practice or library photo.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger generated_media_source before insert on public.generated_media
  for each row execute function private.check_generated_source();
