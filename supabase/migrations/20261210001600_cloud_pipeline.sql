-- Sprint 8 · Phase 1: cloud-to-campaign pipeline foundations.
--
--   cloud_connections   one row per linked cloud account (practice-owned by default, founder-owned optional)
--   folder_mappings     a cloud folder mapped to a practice (replaces practice_watch_folders as the sync source)
--   ingestion_jobs      one row per remote file; forward-only state machine, idempotent on (practice, file)
--   clinical_cases      photos grouped into a case; DB-enforced consent gate
--   campaign_kits       the generated format suite per case; DB-enforced clinician approval for clinical kits
--   edit_requests       practice → founder "request minor edit" queue
--   practice_pipeline_settings   founder-managed weekly case cap (default 5)
--
-- Plus: content_items ↔ case/kit links and new formats, clinical photo lock on
-- media_assets, border-only watermark settings on brand profiles.

-- ---------------------------------------------------------------------------
-- Cloud connections
-- ---------------------------------------------------------------------------

create table public.cloud_connections (
  id uuid primary key default gen_random_uuid(),
  owner_kind text not null check (owner_kind in ('practice', 'founder')),
  practice_id uuid references public.practices (id) on delete cascade,
  connected_by uuid references auth.users (id) on delete set null,
  provider text not null check (provider in ('dropbox', 'google_drive', 'onedrive', 'sandbox')),
  account_label text check (char_length(account_label) <= 200),
  -- sha256 of the provider's stable account id; dedupes reconnects without storing the id.
  account_ref_hash text check (char_length(account_ref_hash) = 64),
  token_ciphertext text,
  -- Practice connections made before Sprint 8 keep their tokens in media_connections.
  legacy_media_connection_id uuid references public.media_connections (id) on delete set null,
  live boolean not null default false,
  status text not null default 'active' check (status in ('active', 'needs_reconnect', 'revoked')),
  quota_used_bytes bigint check (quota_used_bytes >= 0),
  quota_total_bytes bigint check (quota_total_bytes >= 0),
  quota_checked_at timestamptz,
  webhook jsonb not null default '{}',
  last_error text check (char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cloud_owner_matches_practice check ((owner_kind = 'practice') = (practice_id is not null)),
  constraint cloud_has_credentials check (provider = 'sandbox' or status = 'revoked' or token_ciphertext is not null or legacy_media_connection_id is not null)
);
-- One row per cloud account per owner (founder rows have no practice).
create unique index cloud_connections_account on public.cloud_connections (coalesce(practice_id, '00000000-0000-0000-0000-000000000000'::uuid), provider, account_ref_hash)
  where account_ref_hash is not null;
create unique index cloud_connections_one_sandbox on public.cloud_connections (practice_id) where provider = 'sandbox';
create unique index cloud_connections_legacy on public.cloud_connections (legacy_media_connection_id) where legacy_media_connection_id is not null;

-- ---------------------------------------------------------------------------
-- Folder mappings
-- ---------------------------------------------------------------------------

create table public.folder_mappings (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.cloud_connections (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,
  folder_id text not null check (char_length(folder_id) between 1 and 500),
  folder_name text not null check (char_length(folder_name) between 1 and 300),
  purpose text not null default 'clinical_cases' check (purpose in ('clinical_cases', 'team_lifestyle', 'mixed')),
  enabled boolean not null default true,
  auto_detected boolean not null default false,
  sync_cursor text,
  last_event_at timestamptz,
  last_polled_at timestamptz,
  last_synced_at timestamptz,
  file_count integer not null default 0 check (file_count >= 0),
  last_error text check (char_length(last_error) <= 500),
  mapped_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A folder feeds exactly one practice.
  unique (connection_id, folder_id)
);
create index folder_mappings_practice on public.folder_mappings (practice_id);

-- A practice's own cloud account can only ever feed that practice.
create or replace function private.check_folder_mapping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  select owner_kind, practice_id, status into c from public.cloud_connections where id = new.connection_id;
  if c.owner_kind = 'practice' and c.practice_id <> new.practice_id then
    raise exception 'A practice-owned cloud account can only feed its own practice' using errcode = 'check_violation';
  end if;
  if c.status = 'revoked' and new.enabled then
    raise exception 'This cloud connection has been revoked' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger folder_mappings_check before insert or update of connection_id, practice_id, enabled on public.folder_mappings
  for each row execute function private.check_folder_mapping();

-- Mapping health shown in the Master Console.
create or replace function public.folder_mapping_health(p_enabled boolean, p_last_synced_at timestamptz, p_last_error text, p_connection_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when not p_enabled then 'paused'
    when p_connection_status <> 'active' or p_last_error is not null then 'red'
    when p_last_synced_at is null then 'pending'
    when p_last_synced_at < now() - interval '30 minutes' then 'amber'
    else 'green'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Clinical cases (before ingestion_jobs, which references them)
-- ---------------------------------------------------------------------------

create table public.clinical_cases (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  mapping_id uuid references public.folder_mappings (id) on delete set null,
  case_type text not null default 'unclassified'
    check (case_type in ('bonding', 'full_arch', 'invisalign', 'hygiene', 'team_lifestyle', 'unclassified')),
  -- Anything not explicitly team/lifestyle is treated as clinical (safe default).
  is_clinical boolean generated always as (case_type <> 'team_lifestyle') stored,
  classified_by text check (classified_by in ('vision', 'name', 'manual')),
  confidence numeric(4, 3) check (confidence between 0 and 1),
  title text check (char_length(title) <= 200),
  before_asset_ids uuid[] not null default '{}',
  after_asset_ids uuid[] not null default '{}',
  other_asset_ids uuid[] not null default '{}',
  pairing_key text check (char_length(pairing_key) <= 200),
  -- Consent: either a vault patient with recorded consent, or a clinician's attestation.
  vault_patient_id uuid references public.vault_patients (id) on delete set null,
  consent_attested_by uuid references auth.users (id) on delete set null,
  consent_attested_at timestamptz,
  consent_status text not null default 'missing' check (consent_status in ('missing', 'recorded', 'not_required')),
  status text not null default 'collecting'
    check (status in ('collecting', 'needs_consent', 'ready', 'generating', 'generated', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clinical_cases_practice on public.clinical_cases (practice_id, created_at desc);
create index clinical_cases_pairing on public.clinical_cases (practice_id, pairing_key) where status = 'collecting';

-- The consent gate. consent_status is always derived here, never trusted from the caller,
-- and a clinical case cannot move to ready/generating/generated without it.
create or replace function private.clinical_case_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinical boolean := new.case_type <> 'team_lifestyle';
  v_vault boolean := false;
  v_attested boolean := false;
begin
  if new.vault_patient_id is not null then
    select exists (
      select 1 from public.vault_patients p
      where p.id = new.vault_patient_id and p.practice_id = new.practice_id
        and p.consent_recorded_at is not null and p.shredded_at is null
    ) into v_vault;
    if not exists (select 1 from public.vault_patients p where p.id = new.vault_patient_id and p.practice_id = new.practice_id) then
      raise exception 'Patient belongs to another practice' using errcode = 'check_violation';
    end if;
  end if;
  if new.consent_attested_by is not null then
    if new.consent_attested_at is null then new.consent_attested_at := now(); end if;
    select exists (
      select 1 from public.practice_members m
      where m.practice_id = new.practice_id and m.user_id = new.consent_attested_by
        and m.role in ('owner', 'clinician')
    ) into v_attested;
    if not v_attested then
      raise exception 'Only a clinician or owner of this practice can confirm consent' using errcode = 'check_violation';
    end if;
  else
    new.consent_attested_at := null;
  end if;

  new.consent_status := case
    when v_vault or v_attested then 'recorded'
    when not v_clinical then 'not_required'
    else 'missing'
  end;

  if new.status in ('ready', 'generating', 'generated') and new.consent_status = 'missing' then
    raise exception 'Consent gate: a clinical case needs recorded patient consent before content is generated'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger clinical_cases_gate before insert or update on public.clinical_cases
  for each row execute function private.clinical_case_gate();

-- Photos used as before/after evidence are locked (see media_assets below).
create or replace function private.lock_case_photos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.media_assets
     set clinical_lock = true
   where practice_id = new.practice_id
     and id = any (new.before_asset_ids || new.after_asset_ids)
     and not clinical_lock;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ingestion jobs
-- ---------------------------------------------------------------------------

create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  mapping_id uuid references public.folder_mappings (id) on delete set null,
  provider text not null check (provider in ('dropbox', 'google_drive', 'onedrive', 'sandbox', 'upload')),
  trigger text not null check (trigger in ('webhook', 'poll', 'force_sync', 'upload', 'sandbox')),
  -- sha256(provider:file id): the idempotency key. File names are never stored.
  remote_ref_hash text not null check (char_length(remote_ref_hash) = 64),
  status text not null default 'new' check (status in ('new', 'cleaned', 'classified', 'paired', 'done', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  asset_id uuid references public.media_assets (id) on delete set null,
  case_id uuid references public.clinical_cases (id) on delete set null,
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (practice_id, remote_ref_hash)
);
create index ingestion_jobs_feed on public.ingestion_jobs (created_at desc);
create index ingestion_jobs_open on public.ingestion_jobs (status) where status not in ('done', 'failed');

-- Forward-only: new → cleaned → classified → paired → done; any open step → failed; failed → new (retry).
create or replace function private.ingestion_job_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  steps text[] := array['new', 'cleaned', 'classified', 'paired', 'done'];
begin
  if new.status = old.status then return new; end if;
  if old.status = 'done' then
    raise exception 'Ingestion job % is already done', old.id using errcode = 'check_violation';
  end if;
  if new.status = 'failed' then
    new.finished_at := now();
  elsif old.status = 'failed' then
    if new.status <> 'new' then
      raise exception 'A failed job can only be retried from new' using errcode = 'check_violation';
    end if;
    new.attempts := old.attempts + 1;
    new.error := null;
    new.finished_at := null;
  elsif array_position(steps, new.status) <> array_position(steps, old.status) + 1 then
    raise exception 'Ingestion job cannot move from % to %', old.status, new.status using errcode = 'check_violation';
  end if;
  if new.status = 'done' then new.finished_at := now(); end if;
  return new;
end;
$$;
create trigger ingestion_jobs_transition before update of status on public.ingestion_jobs
  for each row execute function private.ingestion_job_transition();

-- ---------------------------------------------------------------------------
-- Campaign kits
-- ---------------------------------------------------------------------------

create table public.campaign_kits (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  case_id uuid references public.clinical_cases (id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  is_clinical boolean not null default true,
  status text not null default 'generating'
    check (status in ('generating', 'ready_for_review', 'approved', 'scheduled', 'failed', 'archived')),
  formats text[] not null default '{}' check (
    formats <@ array['carousel', 'reel', 'story', 'social_post', 'gbp_post', 'newsletter', 'follow_up_email', 'tv_video', 'leaflet']
  ),
  approved_via text check (approved_via in ('clinician', 'autopilot')),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index campaign_kits_feed on public.campaign_kits (practice_id, created_at desc);

create or replace function private.campaign_kit_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ok boolean;
begin
  -- A kit is clinical whenever its case is; this cannot be overridden.
  if new.case_id is not null then
    select c.is_clinical into new.is_clinical from public.clinical_cases c where c.id = new.case_id and c.practice_id = new.practice_id;
    if not found then
      raise exception 'Case belongs to another practice' using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status then
    ok := (old.status, new.status) in (
      ('generating', 'ready_for_review'), ('generating', 'failed'),
      ('ready_for_review', 'approved'), ('ready_for_review', 'generating'), ('ready_for_review', 'archived'),
      ('approved', 'scheduled'), ('approved', 'ready_for_review'), ('approved', 'archived'),
      ('scheduled', 'approved'), ('scheduled', 'archived'),
      ('failed', 'generating'), ('failed', 'archived')
    );
    if not ok then
      raise exception 'Campaign kit cannot move from % to %', old.status, new.status using errcode = 'check_violation';
    end if;
    if new.status = 'ready_for_review' then
      new.approved_via := null; new.approved_by := null; new.approved_at := null;
    end if;
  end if;

  if new.status in ('approved', 'scheduled') then
    if new.approved_at is null then new.approved_at := now(); end if;
    -- Clinical kits: always a clinician or owner of this practice.
    if new.is_clinical then
      if new.approved_via is distinct from 'clinician' or not exists (
        select 1 from public.practice_members m
        where m.practice_id = new.practice_id and m.user_id = new.approved_by and m.role in ('owner', 'clinician')
      ) then
        raise exception 'Clinical campaigns must be approved by a clinician of this practice' using errcode = 'check_violation';
      end if;
    elsif new.approved_via is null then
      raise exception 'Approval must record who or what approved it' using errcode = 'check_violation';
    elsif new.approved_via = 'clinician' and new.approved_by is null then
      raise exception 'Approval must record the approver' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger campaign_kits_transition before insert or update on public.campaign_kits
  for each row execute function private.campaign_kit_transition();

-- ---------------------------------------------------------------------------
-- Edit requests
-- ---------------------------------------------------------------------------

create table public.edit_requests (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  kit_id uuid references public.campaign_kits (id) on delete cascade,
  item_id uuid references public.content_items (id) on delete cascade,
  requested_by uuid references auth.users (id) on delete set null default auth.uid(),
  note text not null check (char_length(btrim(note)) between 3 and 1000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'done', 'declined')),
  response text check (char_length(response) <= 1000),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint edit_request_target check (kit_id is not null or item_id is not null)
);
create index edit_requests_queue on public.edit_requests (status, created_at);

create or replace function private.check_edit_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kit_id is not null and not exists (select 1 from public.campaign_kits k where k.id = new.kit_id and k.practice_id = new.practice_id) then
    raise exception 'Campaign belongs to another practice' using errcode = 'check_violation';
  end if;
  if new.item_id is not null and not exists (select 1 from public.content_items i where i.id = new.item_id and i.practice_id = new.practice_id) then
    raise exception 'Design belongs to another practice' using errcode = 'check_violation';
  end if;
  if new.status in ('done', 'declined') and new.resolved_at is null then new.resolved_at := now(); end if;
  return new;
end;
$$;
create trigger edit_requests_check before insert or update on public.edit_requests
  for each row execute function private.check_edit_request();

-- ---------------------------------------------------------------------------
-- Weekly case cap (founder-managed)
-- ---------------------------------------------------------------------------

create table public.practice_pipeline_settings (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  weekly_case_cap integer not null default 5 check (weekly_case_cap between 0 and 100),
  paused boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.practice_pipeline_settings (practice_id) select id from public.practices on conflict do nothing;

create or replace function private.create_pipeline_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.practice_pipeline_settings (practice_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger practices_pipeline_settings after insert on public.practices
  for each row execute function private.create_pipeline_settings();

-- Cases used this London calendar week (Monday 00:00) against the cap.
create or replace function public.case_quota(p_practice_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select coalesce((select weekly_case_cap from public.practice_pipeline_settings where practice_id = p_practice_id), 5) as cap,
           coalesce((select paused from public.practice_pipeline_settings where practice_id = p_practice_id), false) as paused,
           (date_trunc('week', now() at time zone 'Europe/London') at time zone 'Europe/London') as week_start
  ), u as (
    select count(*)::int as used from public.campaign_kits k, s
    where k.practice_id = p_practice_id and k.case_id is not null and k.created_at >= s.week_start and k.status <> 'failed'
  )
  select case when private.is_member(p_practice_id) or private.is_platform_admin() or (select auth.uid()) is null then
    jsonb_build_object('cap', s.cap, 'used', u.used, 'remaining', greatest(s.cap - u.used, 0), 'paused', s.paused, 'week_start', s.week_start)
  end
  from s, u;
$$;

-- ---------------------------------------------------------------------------
-- Existing tables
-- ---------------------------------------------------------------------------

-- Designs belong to a case and a kit; two new formats.
alter table public.content_items
  add column case_id uuid references public.clinical_cases (id) on delete set null,
  add column kit_id uuid references public.campaign_kits (id) on delete set null;
create index content_items_kit on public.content_items (kit_id) where kit_id is not null;
alter table public.content_items drop constraint if exists content_items_format_check;
alter table public.content_items add constraint content_items_format_check
  check (format in ('social_post', 'carousel', 'story', 'reel', 'tv_video', 'leaflet', 'newsletter', 'gbp_post', 'follow_up_email'));

-- Clinical photo lock: before/after evidence may be framed (crop/rotate/mirror) and have
-- identifying areas redacted, but never retouched. Once locked, always locked.
alter table public.media_assets add column clinical_lock boolean not null default false;

create or replace function private.enforce_clinical_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.clinical_lock and not new.clinical_lock then
    raise exception 'Clinical photo lock cannot be removed' using errcode = 'check_violation';
  end if;
  if new.clinical_lock and new.edit_recipe is distinct from old.edit_recipe and exists (
    select 1 from jsonb_object_keys(coalesce(new.edit_recipe, '{}'::jsonb)) k
    where k not in ('crop', 'rotate', 'flip', 'redactions')
  ) then
    raise exception 'Clinical before/after photos can only be cropped, never retouched' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger media_assets_clinical_lock before update on public.media_assets
  for each row execute function private.enforce_clinical_lock();

create trigger clinical_cases_lock_photos after insert or update of before_asset_ids, after_asset_ids on public.clinical_cases
  for each row execute function private.lock_case_photos();

-- Watermark: positions are border-only by construction, never over a clinical photo.
alter table public.practice_brand_profiles
  add column watermark_enabled boolean not null default false,
  add column watermark_text text check (char_length(watermark_text) <= 80),
  add column watermark_position text not null default 'bottom_border' check (watermark_position in ('bottom_border', 'top_border')),
  add column watermark_show_logo boolean not null default true;

-- ---------------------------------------------------------------------------
-- Backfill from Sprint 6 watch folders / connections
-- ---------------------------------------------------------------------------

insert into public.cloud_connections (owner_kind, practice_id, connected_by, provider, account_label, legacy_media_connection_id, live, created_at)
select 'practice', mc.practice_id, mc.user_id, mc.provider, mc.account_label, mc.id, mc.live, mc.created_at
from public.media_connections mc
where mc.token_ciphertext is not null
on conflict do nothing;

insert into public.cloud_connections (owner_kind, practice_id, provider, account_label, live)
select distinct 'practice', wf.practice_id, 'sandbox', 'Sandbox samples', false
from public.practice_watch_folders wf where wf.provider = 'sandbox'
on conflict do nothing;

insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name, enabled, auto_detected, sync_cursor, last_synced_at, last_error, mapped_by, created_at)
select c.id, wf.practice_id, wf.folder_id, wf.folder_name, wf.enabled, wf.auto_detected, wf.sync_cursor, wf.last_synced_at, wf.last_error, wf.created_by, wf.created_at
from public.practice_watch_folders wf
join public.cloud_connections c on c.practice_id = wf.practice_id and (
  (wf.provider = 'sandbox' and c.provider = 'sandbox')
  or (c.provider = wf.provider and c.legacy_media_connection_id in (
        select mc.id from public.media_connections mc
        where mc.practice_id = wf.practice_id and mc.user_id = wf.connection_user_id and mc.provider = wf.provider))
)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Housekeeping: updated_at + audit
-- ---------------------------------------------------------------------------

create trigger cloud_connections_updated before update on public.cloud_connections for each row execute function private.set_updated_at();
create trigger folder_mappings_updated before update on public.folder_mappings for each row execute function private.set_updated_at();
create trigger ingestion_jobs_updated before update on public.ingestion_jobs for each row execute function private.set_updated_at();
create trigger clinical_cases_updated before update on public.clinical_cases for each row execute function private.set_updated_at();
create trigger campaign_kits_updated before update on public.campaign_kits for each row execute function private.set_updated_at();
create trigger edit_requests_updated before update on public.edit_requests for each row execute function private.set_updated_at();
create trigger pipeline_settings_updated before update on public.practice_pipeline_settings for each row execute function private.set_updated_at();

create trigger cloud_connections_audit after insert or update or delete on public.cloud_connections for each row execute function audit.capture();
create trigger folder_mappings_audit after insert or update or delete on public.folder_mappings for each row execute function audit.capture();
create trigger clinical_cases_audit after insert or update or delete on public.clinical_cases for each row execute function audit.capture();
create trigger campaign_kits_audit after insert or update or delete on public.campaign_kits for each row execute function audit.capture();
create trigger edit_requests_audit after insert or update or delete on public.edit_requests for each row execute function audit.capture();
create trigger pipeline_settings_audit after insert or update or delete on public.practice_pipeline_settings for each row execute function audit.capture();

-- ---------------------------------------------------------------------------
-- RLS + column grants. All writes are server-side except an edit request.
-- ---------------------------------------------------------------------------

alter table public.cloud_connections enable row level security;
alter table public.folder_mappings enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.clinical_cases enable row level security;
alter table public.campaign_kits enable row level security;
alter table public.edit_requests enable row level security;
alter table public.practice_pipeline_settings enable row level security;

revoke all on public.cloud_connections, public.folder_mappings, public.ingestion_jobs, public.clinical_cases,
  public.campaign_kits, public.edit_requests, public.practice_pipeline_settings from anon, authenticated;

-- Tokens, webhook secrets and sync cursors are never selectable.
grant select (id, owner_kind, practice_id, provider, account_label, live, status, quota_used_bytes, quota_total_bytes, quota_checked_at, last_error, created_at, updated_at)
  on public.cloud_connections to authenticated;
create policy "cloud: practice sees its own accounts, founder sees all" on public.cloud_connections for select to authenticated
  using ((owner_kind = 'practice' and private.is_member(practice_id)) or private.is_platform_admin());

grant select (id, connection_id, practice_id, folder_name, purpose, enabled, auto_detected, last_event_at, last_polled_at, last_synced_at, file_count, last_error, created_at, updated_at)
  on public.folder_mappings to authenticated;
create policy "mappings: members and founder read" on public.folder_mappings for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

grant select (id, practice_id, mapping_id, provider, trigger, status, attempts, asset_id, case_id, error, created_at, updated_at, finished_at)
  on public.ingestion_jobs to authenticated;
create policy "ingestion: founder reads" on public.ingestion_jobs for select to authenticated
  using (private.is_platform_admin());

grant select on public.clinical_cases to authenticated;
create policy "cases: members and founder read" on public.clinical_cases for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

grant select on public.campaign_kits to authenticated;
create policy "kits: members and founder read" on public.campaign_kits for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

grant select on public.edit_requests to authenticated;
grant insert (practice_id, kit_id, item_id, note) on public.edit_requests to authenticated;
create policy "edit requests: members and founder read" on public.edit_requests for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());
create policy "edit requests: creators ask" on public.edit_requests for insert to authenticated
  with check (
    private.has_role(practice_id, array['owner', 'clinician', 'marketing']::public.practice_role[])
    and requested_by = (select auth.uid()) and status = 'open'
  );

grant select on public.practice_pipeline_settings to authenticated;
create policy "pipeline settings: members and founder read" on public.practice_pipeline_settings for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

revoke all on function public.case_quota(uuid) from public, anon;
grant execute on function public.case_quota(uuid) to authenticated;
