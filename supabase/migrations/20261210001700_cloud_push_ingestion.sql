-- Sprint 8 · Phase 2: instant notifications, job processing metadata, quota.

-- ---------------------------------------------------------------------------
-- Push notifications on cloud connections
-- ---------------------------------------------------------------------------

alter table public.cloud_connections
  -- sha256(provider:provider account id). Dropbox webhooks name accounts, so this routes them.
  add column push_key_hash text check (char_length(push_key_hash) = 64),
  add column push_status text not null default 'off' check (push_status in ('off', 'live', 'polling_only', 'error')),
  add column push_expires_at timestamptz,
  add column last_notification_at timestamptz;

create index cloud_connections_push_key on public.cloud_connections (push_key_hash) where push_key_hash is not null;
-- Google channel / Graph subscription ids we issued (stored inside the server-only webhook json).
create unique index cloud_connections_channel on public.cloud_connections ((webhook ->> 'channelId')) where webhook ? 'channelId';
create index cloud_connections_push_due on public.cloud_connections (push_expires_at) where push_status = 'live' and push_expires_at is not null;

grant select (push_status, push_expires_at, last_notification_at) on public.cloud_connections to authenticated;

-- ---------------------------------------------------------------------------
-- Ingestion job metadata
-- ---------------------------------------------------------------------------

alter table public.ingestion_jobs
  -- Provider file id, needed to re-download on retry. Server-only; never the file name.
  add column remote_file_id text check (char_length(remote_file_id) <= 500),
  add column remote_rev_hash text check (char_length(remote_rev_hash) = 64),
  add column media_type text not null default 'photo' check (media_type in ('photo', 'video')),
  add column capture_source text not null default 'unknown' check (capture_source in ('mobile', 'dslr', 'unknown')),
  add column size_bytes bigint check (size_bytes >= 0),
  -- Category and tags derived from the file/folder name at listing time (the name itself is discarded).
  add column hint_category text check (char_length(hint_category) <= 40),
  add column hint_tags text[] not null default '{}' check (cardinality(hint_tags) <= 20),
  -- Hook for Phase 3 AI polish. Raw (scrubbed) originals stay untouched; enhancement writes derivatives.
  add column enhancement_status text not null default 'pending'
    check (enhancement_status in ('pending', 'queued', 'not_needed', 'done', 'skipped_locked', 'failed')),
  -- Why a job is waiting at "new" (e.g. videos until the video pipeline ships).
  add column deferred_reason text check (deferred_reason in ('video_pipeline', 'paused', 'cap_reached')),
  add column next_attempt_at timestamptz;

create index ingestion_jobs_practice_feed on public.ingestion_jobs (practice_id, created_at desc);
create index ingestion_jobs_retry on public.ingestion_jobs (next_attempt_at) where status = 'failed' and next_attempt_at is not null;

grant select (remote_rev_hash, media_type, capture_source, size_bytes, hint_category, hint_tags, enhancement_status, deferred_reason, next_attempt_at)
  on public.ingestion_jobs to authenticated;

-- Retrying a failed job resets enhancement too.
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
    if old.attempts >= 20 then
      raise exception 'Ingestion job % has used all its retries', old.id using errcode = 'check_violation';
    end if;
    new.attempts := old.attempts + 1;
    new.error := null;
    new.finished_at := null;
    new.next_attempt_at := null;
    new.enhancement_status := 'pending';
  elsif array_position(steps, new.status) <> array_position(steps, old.status) + 1 then
    raise exception 'Ingestion job cannot move from % to %', old.status, new.status using errcode = 'check_violation';
  end if;
  if new.status = 'done' then
    new.finished_at := now();
    new.deferred_reason := null;
  end if;
  return new;
end;
$$;

-- Founder feed: one row per job with names joined in (service role / platform admin only).
create or replace view public.ingestion_feed
with (security_invoker = true)
as
select j.id, j.created_at, j.updated_at, j.finished_at, j.status, j.attempts, j.error, j.trigger, j.provider,
       j.media_type, j.capture_source, j.size_bytes, j.hint_category, j.enhancement_status, j.deferred_reason,
       j.asset_id, j.case_id, j.practice_id, p.name as practice_name, j.mapping_id, m.folder_name,
       left(j.remote_ref_hash, 8) as ref_short
from public.ingestion_jobs j
join public.practices p on p.id = j.practice_id
left join public.folder_mappings m on m.id = j.mapping_id;

revoke all on public.ingestion_feed from anon, authenticated;
