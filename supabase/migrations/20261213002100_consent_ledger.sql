-- Consent ledger v1 + safety gates (designed with a Gemini review; see DECISIONS.md).
--
--   * case_consent_events: append-only grant/revoke events per clinical case, with a UK-pilot scope
--     (channels, full face yes/no, signed/expiry dates) and a SHA-256 fingerprint of either the uploaded
--     consent document or the canonical attestation. Audited in the hash-chained audit log.
--   * Consent is derived from the latest event (plus the vault path), never from a flag. Expiry is
--     evaluated at read time in UK dates, so it fails closed without anyone recording an event.
--   * One rule, private.consent_allows(case, channel), is enforced at kit creation, scheduling and
--     publishing (DB) and at ZIP / single download / editor handoff (app, through public.consent_check).
--   * Withdrawal (owner, clinician or marketing; reason optional) cancels queued posts, blocks the case's
--     campaigns and returns already-published posts for manual takedown. Nothing is auto-unpublished.
--   * A daily sweep applies the same effects when consent expires.
-- Idempotent.

-- ---------------------------------------------------------------- vocabulary
create or replace function private.consent_channels()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['social', 'web', 'email', 'print', 'in_practice']::text[] $$;

-- Where a design is used. One place, shared by the DB checks and (mirrored) the app.
create or replace function private.channel_for_format(p_format text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_format in ('carousel', 'reel', 'story', 'social_post') then 'social'
    when p_format = 'gbp_post' then 'web'
    when p_format in ('newsletter', 'follow_up_email') then 'email'
    when p_format = 'leaflet' then 'print'
    when p_format = 'tv_video' then 'in_practice'
    else 'unmapped' -- fails closed: no consent covers an unknown use
  end
$$;

create or replace function private.london_today(p_at timestamptz default now())
returns date
language sql
stable
set search_path = ''
as $$ select (p_at at time zone 'Europe/London')::date $$;

-- ---------------------------------------------------------------- ledger
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'clinical_cases_practice_id_id_key') then
    alter table public.clinical_cases add constraint clinical_cases_practice_id_id_key unique (practice_id, id);
  end if;
end $$;

create table if not exists public.case_consent_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  practice_id uuid not null,
  case_id uuid not null,
  kind text not null check (kind in ('grant', 'revoke')),
  channels text[] not null default '{}',
  includes_full_face boolean not null default false,
  photos_checked_no_full_face boolean not null default false,
  signed_on date,
  expires_on date,
  hash text check (hash ~ '^[0-9a-f]{64}$'),
  hash_basis text check (hash_basis in ('document_sha256', 'canonical_attestation_sha256')),
  form_version text check (char_length(form_version) <= 60),
  actor uuid references auth.users (id) on delete set null,
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  foreign key (practice_id, case_id) references public.clinical_cases (practice_id, id) on delete cascade,
  constraint consent_event_shape check (
    (kind = 'grant' and cardinality(channels) > 0 and channels <@ private.consent_channels()
      and signed_on is not null and hash is not null and hash_basis is not null
      and (expires_on is null or expires_on >= signed_on))
    or (kind = 'revoke' and cardinality(channels) = 0 and not includes_full_face and not photos_checked_no_full_face
      and signed_on is null and expires_on is null)
  )
);
create index if not exists case_consent_events_case on public.case_consent_events (case_id, created_at desc, seq desc);

create or replace function private.consent_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Consent records are append-only: record a new grant or withdrawal instead' using errcode = 'insufficient_privilege';
end $$;
drop trigger if exists case_consent_events_append_only on public.case_consent_events;
create trigger case_consent_events_append_only before update or delete on public.case_consent_events
  for each row execute function private.consent_events_append_only();
drop trigger if exists case_consent_events_no_truncate on public.case_consent_events;
create trigger case_consent_events_no_truncate before truncate on public.case_consent_events
  for each statement execute function private.consent_events_append_only();
drop trigger if exists case_consent_events_audit on public.case_consent_events;
create trigger case_consent_events_audit after insert on public.case_consent_events
  for each row execute function audit.capture();

alter table public.case_consent_events enable row level security;
revoke all on public.case_consent_events from public, anon, authenticated;
revoke update, delete, truncate on public.case_consent_events from service_role;
grant select (id, practice_id, case_id, kind, channels, includes_full_face, photos_checked_no_full_face, signed_on, expires_on, hash, hash_basis, form_version, actor, reason, created_at)
  on public.case_consent_events to authenticated;
drop policy if exists "members read consent events" on public.case_consent_events;
create policy "members read consent events" on public.case_consent_events
  for select to authenticated using (private.is_member(practice_id));

-- ---------------------------------------------------------------- derived state
-- Pure ledger read (no clinical_cases access, so the case gate trigger can call it).
drop function if exists private.consent_from_ledger(uuid, uuid, uuid);
create or replace function private.consent_from_ledger(p_case_id uuid, p_vault_patient_id uuid, p_practice_id uuid, p_at timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e record;
  v_recorded timestamptz;
  v_shredded timestamptz;
begin
  if p_vault_patient_id is not null then
    select consent_recorded_at, shredded_at into v_recorded, v_shredded from public.vault_patients where id = p_vault_patient_id and practice_id = p_practice_id;
    if v_shredded is not null then
      return jsonb_build_object('active', false, 'state', 'revoked', 'reason', 'Patient record erased');
    end if;
  end if;
  select * into e from public.case_consent_events where case_id = p_case_id order by created_at desc, seq desc limit 1;
  if e.id is null then
    if v_recorded is not null then
      -- Vault patients consented to identifiable use when they were recorded.
      return jsonb_build_object('active', true, 'state', 'granted', 'channels', to_jsonb(private.consent_channels()), 'full_face', true, 'photos_checked', true, 'expires_on', null, 'via', 'vault');
    end if;
    return jsonb_build_object('active', false, 'state', 'none');
  end if;
  if e.kind = 'revoke' then
    return jsonb_build_object('active', false, 'state', 'revoked', 'reason', coalesce(e.reason, 'Consent withdrawn'), 'at', e.created_at);
  end if;
  if e.expires_on is not null and e.expires_on < private.london_today(p_at) then
    return jsonb_build_object('active', false, 'state', 'expired', 'expires_on', e.expires_on);
  end if;
  return jsonb_build_object('active', true, 'state', 'granted', 'channels', to_jsonb(e.channels), 'full_face', e.includes_full_face,
    'photos_checked', e.photos_checked_no_full_face, 'checked_at', e.created_at, 'expires_on', e.expires_on, 'signed_on', e.signed_on, 'hash', e.hash, 'via', 'ledger');
end $$;

drop function if exists private.case_consent(uuid);
create or replace function private.case_consent(p_case_id uuid, p_at timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c record;
begin
  select id, practice_id, vault_patient_id, is_clinical into c from public.clinical_cases where id = p_case_id;
  if c.id is null then return jsonb_build_object('active', false, 'state', 'none'); end if;
  if not c.is_clinical then
    return jsonb_build_object('active', true, 'state', 'not_required', 'channels', to_jsonb(private.consent_channels()), 'full_face', true, 'photos_checked', true);
  end if;
  return private.consent_from_ledger(c.id, c.vault_patient_id, c.practice_id, p_at);
end $$;

-- Does this case's photo set need full-face consent? face_seen = vision saw a face; unscreened = a photo
-- nobody has checked. A clinician's "no full face" attestation covers only photos that existed when made.
drop function if exists private.case_face_status(uuid);
create or replace function private.case_face_status(p_case_id uuid, p_checked_at timestamptz default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with photos as (
    select unnest(c.before_asset_ids || c.after_asset_ids || c.other_asset_ids) as asset_id
    from public.clinical_cases c where c.id = p_case_id
  ), flags as (
    select (select j.faces_visible from public.ingestion_jobs j where j.asset_id = p.asset_id order by j.created_at desc limit 1) as faces,
           (select a.created_at from public.media_assets a where a.id = p.asset_id) as added_at
    from photos p
  )
  select case
    when exists (select 1 from flags where faces) then 'face_seen'
    when exists (select 1 from flags where faces is null and (p_checked_at is null or added_at is null or added_at > p_checked_at)) then 'unscreened'
    else 'no_face'
  end
$$;

-- The one rule. Returns null when allowed, otherwise the reason. p_channel null = any use at all.
drop function if exists private.consent_allows(uuid, text);
create or replace function private.consent_allows(p_case_id uuid, p_channel text default null, p_at timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s jsonb := private.case_consent(p_case_id, p_at);
  f text;
begin
  if not (s ->> 'active')::boolean then
    return case s ->> 'state'
      when 'revoked' then 'consent: Consent has been withdrawn'
      when 'expired' then 'consent: Consent expired on ' || to_char((s ->> 'expires_on')::date, 'DD Mon YYYY')
      else 'consent: Waiting for patient consent' end;
  end if;
  if s ->> 'state' = 'not_required' then return null; end if;
  if p_channel is not null and not coalesce((s -> 'channels') ? p_channel, false) then
    return 'consent: The patient''s consent doesn''t cover ' || case p_channel when 'web' then 'website & Google Business Profile' when 'in_practice' then 'in-practice screens' else p_channel end;
  end if;
  if not (s ->> 'full_face')::boolean then
    f := private.case_face_status(p_case_id, case when coalesce((s ->> 'photos_checked')::boolean, false) then (s ->> 'checked_at')::timestamptz end);
    if f = 'face_seen' then
      return 'consent: A full face is visible but the consent doesn''t cover identifiable photos';
    elsif f = 'unscreened' then
      return 'consent: Photos haven''t been checked for full faces; confirm they show none, or record consent that covers them';
    end if;
  end if;
  return null;
end $$;

-- Server-side check for the app (ZIP, downloads, editor handoff, publish worker). Service role only.
create or replace function public.consent_check(p_case_id uuid, p_channel text default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$ select private.consent_allows(p_case_id, p_channel) $$;
revoke all on function public.consent_check(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- case gate: derived from the ledger
alter table public.clinical_cases drop constraint if exists clinical_cases_consent_status_check;
alter table public.clinical_cases add constraint clinical_cases_consent_status_check
  check (consent_status in ('missing', 'recorded', 'not_required', 'revoked', 'expired'));

create or replace function private.clinical_case_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clinical boolean := new.case_type <> 'team_lifestyle';
  s jsonb;
begin
  if new.vault_patient_id is not null and not exists (
    select 1 from public.vault_patients p where p.id = new.vault_patient_id and p.practice_id = new.practice_id
  ) then
    raise exception 'Patient belongs to another practice' using errcode = 'check_violation';
  end if;
  if new.consent_attested_by is not null and (tg_op = 'INSERT' or new.consent_attested_by is distinct from old.consent_attested_by) then
    if not exists (
      select 1 from public.practice_members m
      where m.practice_id = new.practice_id and m.user_id = new.consent_attested_by and m.role in ('owner', 'clinician')
    ) then
      raise exception 'Only a clinician or owner of this practice can confirm consent' using errcode = 'check_violation';
    end if;
    new.consent_attested_at := coalesce(new.consent_attested_at, now());
  end if;

  if not v_clinical then
    new.consent_status := 'not_required';
  else
    s := private.consent_from_ledger(new.id, new.vault_patient_id, new.practice_id);
    new.consent_status := case
      when (s ->> 'active')::boolean then 'recorded'
      when s ->> 'state' = 'revoked' then 'revoked'
      when s ->> 'state' = 'expired' then 'expired'
      else 'missing' end;
  end if;

  -- Gate transitions INTO generation states only, so withdrawal can never be blocked by the gate.
  if new.status in ('ready', 'generating', 'generated') and new.consent_status not in ('recorded', 'not_required')
     and (tg_op = 'INSERT' or old.status not in ('ready', 'generating', 'generated')) then
    raise exception 'Consent gate: a clinical case needs recorded patient consent before content is generated'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Legacy attestations become ledger grants (scope as the old flow implied; marked as legacy).
insert into public.case_consent_events (practice_id, case_id, kind, channels, includes_full_face, photos_checked_no_full_face, signed_on, hash, hash_basis, form_version, actor, created_at)
select c.practice_id, c.id, 'grant', private.consent_channels(), false, false,
       (c.consent_attested_at at time zone 'Europe/London')::date,
       encode(sha256(convert_to(jsonb_build_object('case', c.id, 'actor', c.consent_attested_by, 'at', c.consent_attested_at, 'form_version', 'legacy-attestation')::text, 'UTF8')), 'hex'),
       'canonical_attestation_sha256', 'legacy-attestation', c.consent_attested_by, c.consent_attested_at
from public.clinical_cases c
where c.consent_attested_by is not null and c.consent_attested_at is not null
  and not exists (select 1 from public.case_consent_events e where e.case_id = c.id);

-- ---------------------------------------------------------------- campaigns & posts
alter table public.campaign_kits
  add column if not exists consent_blocked_at timestamptz,
  add column if not exists consent_block_reason text check (char_length(consent_block_reason) <= 300);
alter table public.scheduled_posts
  add column if not exists consent_flag text check (consent_flag in ('published_after_revoke'));

-- Side effects of withdrawal or expiry. Idempotent. Returns already-published posts for takedown.
create or replace function private.apply_consent_block(p_case_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancelled jsonb;
  v_blocked int;
  v_published jsonb;
begin
  -- Cancelled here; posts already handed to a provider are also returned so the app can cancel them there.
  with c as (
    update public.scheduled_posts sp
       set status = 'cancelled', error = left(p_reason, 200)
     where sp.status = 'queued'
       and sp.content_item_id in (select i.id from public.content_items i where i.case_id = p_case_id)
    returning sp.id, sp.practice_id, sp.provider, sp.provider_post_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'practice_id', practice_id, 'provider', provider, 'provider_post_id', provider_post_id)), '[]'::jsonb) into v_cancelled from c;
  update public.campaign_kits k
     set consent_blocked_at = now(), consent_block_reason = left(p_reason, 300)
   where k.case_id = p_case_id and k.consent_blocked_at is null and k.status not in ('failed', 'archived');
  get diagnostics v_blocked = row_count;
  update public.clinical_cases set status = 'needs_consent' where id = p_case_id and status = 'ready';
  select coalesce(jsonb_agg(jsonb_build_object('id', sp.id, 'platforms', sp.platforms, 'post_urls', sp.post_urls, 'published_at', sp.scheduled_for)), '[]'::jsonb)
    into v_published
    from public.scheduled_posts sp
   where sp.status in ('published', 'publishing')
     and sp.content_item_id in (select i.id from public.content_items i where i.case_id = p_case_id);
  return jsonb_build_object('cancelled', jsonb_array_length(v_cancelled), 'cancelled_posts', v_cancelled, 'blocked_kits', v_blocked, 'published', v_published);
end $$;

-- ---------------------------------------------------------------- RPCs
create or replace function public.record_case_consent(
  p_case_id uuid,
  p_channels text[],
  p_full_face boolean,
  p_signed_on date,
  p_expires_on date default null,
  p_document_sha256 text default null,
  p_form_version text default 'chairside-v1',
  p_photos_checked_no_full_face boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  v_uid uuid := auth.uid();
  v_channels text[];
  v_hash text;
  v_basis text;
  v_now timestamptz := now();
begin
  select id, practice_id, is_clinical into c from public.clinical_cases where id = p_case_id for update;
  if c.id is null or v_uid is null or not private.has_role(c.practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'Only a clinician or owner of this practice can record consent' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct ch order by ch), '{}') into v_channels from unnest(p_channels) ch;
  if cardinality(v_channels) = 0 or not v_channels <@ private.consent_channels() then
    raise exception 'Choose where the patient agreed their photos can be used' using errcode = 'check_violation';
  end if;
  if p_signed_on is null or p_signed_on > private.london_today() then
    raise exception 'The consent date can''t be in the future' using errcode = 'check_violation';
  end if;
  if p_expires_on is not null and p_expires_on < private.london_today() then
    raise exception 'That consent has already expired' using errcode = 'check_violation';
  end if;
  if p_document_sha256 is not null and lower(p_document_sha256) ~ '^[0-9a-f]{64}$' then
    v_hash := lower(p_document_sha256);
    v_basis := 'document_sha256';
  else
    v_basis := 'canonical_attestation_sha256';
    v_hash := encode(sha256(convert_to(jsonb_build_object(
      'case', c.id, 'channels', to_jsonb(v_channels), 'full_face', coalesce(p_full_face, false),
      'photos_checked', coalesce(p_photos_checked_no_full_face, false), 'signed_on', p_signed_on, 'expires_on', p_expires_on,
      'form_version', left(coalesce(p_form_version, 'chairside-v1'), 60), 'actor', v_uid, 'at', v_now)::text, 'UTF8')), 'hex');
  end if;
  insert into public.case_consent_events (practice_id, case_id, kind, channels, includes_full_face, photos_checked_no_full_face, signed_on, expires_on, hash, hash_basis, form_version, actor, created_at)
  values (c.practice_id, c.id, 'grant', v_channels, coalesce(p_full_face, false), coalesce(p_photos_checked_no_full_face, false), p_signed_on, p_expires_on,
          v_hash, v_basis, left(coalesce(p_form_version, 'chairside-v1'), 60), v_uid, v_now);
  -- Re-run the gate; a waiting case becomes ready. Blocked campaigns stay blocked (unblocking is explicit).
  update public.clinical_cases
     set consent_attested_by = v_uid,
         status = case when status = 'needs_consent' then 'ready' else status end
   where id = c.id;
  return private.case_consent(c.id);
end $$;
revoke all on function public.record_case_consent(uuid, text[], boolean, date, date, text, text, boolean) from public, anon;
grant execute on function public.record_case_consent(uuid, text[], boolean, date, date, text, text, boolean) to authenticated;

create or replace function public.revoke_case_consent(p_case_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  v_uid uuid := auth.uid();
  v_effects jsonb;
begin
  select id, practice_id into c from public.clinical_cases where id = p_case_id for update;
  -- As easy to withdraw as to give: anyone who creates content for the practice can withdraw.
  if c.id is null or v_uid is null or not private.has_role(c.practice_id, array['owner', 'clinician', 'marketing']::public.practice_role[]) then
    raise exception 'You can''t withdraw consent for this case' using errcode = '42501';
  end if;
  insert into public.case_consent_events (practice_id, case_id, kind, actor, reason)
  values (c.practice_id, c.id, 'revoke', v_uid, nullif(left(trim(coalesce(p_reason, '')), 500), ''));
  v_effects := private.apply_consent_block(c.id, 'Consent withdrawn');
  update public.clinical_cases set updated_at = now() where id = c.id; -- re-derive consent_status
  return v_effects;
end $$;
revoke all on function public.revoke_case_consent(uuid, text) from public, anon;
grant execute on function public.revoke_case_consent(uuid, text) to authenticated;

-- The old one-click attestation granted every channel; it is retired from the app.
do $$ begin
  if exists (select 1 from pg_proc where proname = 'attest_case_consent' and pronamespace = 'public'::regnamespace) then
    revoke all on function public.attest_case_consent(uuid) from public, anon, authenticated;
  end if;
end $$;

-- Daily: expired consent gets the same effects as a withdrawal (idempotent).
drop function if exists public.sweep_expired_consent();
create or replace function public.sweep_expired_consent()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n int := 0;
  v_posts jsonb := '[]'::jsonb;
  v_eff jsonb;
begin
  for r in
    select c.id from public.clinical_cases c
     where c.is_clinical
       and (private.case_consent(c.id) ->> 'state') = 'expired'
       and (exists (select 1 from public.campaign_kits k where k.case_id = c.id and k.consent_blocked_at is null and k.status not in ('failed', 'archived'))
            or exists (select 1 from public.scheduled_posts sp join public.content_items i on i.id = sp.content_item_id where i.case_id = c.id and sp.status = 'queued')
            or c.consent_status <> 'expired')
  loop
    v_eff := private.apply_consent_block(r.id, 'Consent expired');
    v_posts := v_posts || (v_eff -> 'cancelled_posts');
    update public.clinical_cases set updated_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return jsonb_build_object('cases', n, 'cancelled_posts', v_posts);
end $$;
revoke all on function public.sweep_expired_consent() from public, anon, authenticated;

-- ---------------------------------------------------------------- C1: kit creation
create or replace function public.start_campaign_kit(p_practice_id uuid, p_case_id uuid, p_title text, p_formats text[], p_origin text default 'case', p_topic text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q jsonb;
  c record;
  v_kit uuid;
  v_clinical boolean := false;
  v_reason text;
begin
  perform pg_advisory_xact_lock(hashtextextended('campaign_kit:' || p_practice_id::text, 0));
  q := public.case_quota(p_practice_id);
  if (q ->> 'paused')::boolean then
    raise exception 'paused: Generation is paused for this practice' using errcode = 'P0001';
  end if;
  if (q ->> 'remaining')::int <= 0 then
    raise exception 'cap_reached: Weekly limit of % kits reached; resets %', q ->> 'cap', to_char((q ->> 'resets_at')::timestamptz at time zone 'Europe/London', 'Dy DD Mon') using errcode = 'P0001';
  end if;
  if p_case_id is not null then
    select id, practice_id, status, consent_status, is_clinical into c from public.clinical_cases where id = p_case_id for update;
    if c.id is null or c.practice_id <> p_practice_id then
      raise exception 'not_ready: Case not found' using errcode = 'P0001';
    end if;
    if c.is_clinical then
      v_reason := private.consent_allows(p_case_id, null);
      if v_reason is not null then
        raise exception '%', v_reason using errcode = 'P0001';
      end if;
    end if;
    if c.status <> 'ready' then
      raise exception 'not_ready: Case is %', c.status using errcode = 'P0001';
    end if;
    if exists (select 1 from public.campaign_kits k where k.case_id = p_case_id and k.status not in ('failed', 'archived')) then
      raise exception 'not_ready: This case already has a campaign' using errcode = 'P0001';
    end if;
    update public.clinical_cases set status = 'generating' where id = p_case_id;
    v_clinical := c.is_clinical;
  end if;
  insert into public.campaign_kits (practice_id, case_id, title, formats, origin, topic, status, is_clinical)
  values (p_practice_id, p_case_id, left(p_title, 200), p_formats, p_origin, p_topic, 'generating', v_clinical)
  returning id into v_kit;
  return v_kit;
end;
$$;
revoke all on function public.start_campaign_kit(uuid, uuid, text, text[], text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- C2: scheduling & publishing
create or replace function private.scheduled_post_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  i record;
  v_reason text;
begin
  select ci.case_id, ci.format, ci.kit_id into i from public.content_items ci where ci.id = new.content_item_id;
  if i.case_id is null then return new; end if;

  if new.status in ('queued', 'publishing') and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    perform 1 from public.clinical_cases where id = i.case_id for share;
    -- A blocked campaign blocks its case until someone unblocks it on purpose (re-consent isn't enough).
    if exists (select 1 from public.campaign_kits k where (k.id = i.kit_id or k.case_id = i.case_id) and k.consent_blocked_at is not null) then
      raise exception 'consent: This campaign is blocked because consent was withdrawn or expired' using errcode = 'check_violation';
    end if;
    v_reason := private.consent_allows(i.case_id, private.channel_for_format(i.format));
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'check_violation';
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'published' and old.status is distinct from 'published' then
    -- The provider may already have posted; record it and flag it rather than lose the trail.
    if private.consent_allows(i.case_id, private.channel_for_format(i.format)) is not null then
      new.consent_flag := 'published_after_revoke';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists scheduled_posts_consent on public.scheduled_posts;
create trigger scheduled_posts_consent before insert or update on public.scheduled_posts
  for each row execute function private.scheduled_post_consent();
