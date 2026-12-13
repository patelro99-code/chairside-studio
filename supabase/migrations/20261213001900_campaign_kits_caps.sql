-- Sprint 8 · Phase 4: campaign kit generation, weekly caps. Idempotent (safe to re-run).

alter table public.campaign_kits
  add column if not exists origin text not null default 'case' check (origin in ('case', 'topic', 'weekly')),
  add column if not exists topic text check (char_length(topic) <= 200),
  -- Google Business Profile local-post body and the Reel shot plan (see packages/content/src/kit.ts).
  add column if not exists payloads jsonb not null default '{}',
  -- { passed, needs_revision, needs_clinician_signoff, total } across the kit's assets.
  add column if not exists compliance_summary jsonb not null default '{}',
  add column if not exists generated_at timestamptz;

-- A kit and its designs agree on practice and case.
create or replace function private.check_kit_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kit_id is not null and not exists (
    select 1 from public.campaign_kits k where k.id = new.kit_id and k.practice_id = new.practice_id and (new.case_id is null or k.case_id is not distinct from new.case_id)
  ) then
    raise exception 'Design and campaign belong to different practices or cases' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
drop trigger if exists content_items_kit_check on public.content_items;
create trigger content_items_kit_check before insert or update of kit_id, case_id on public.content_items
  for each row execute function private.check_kit_item();

-- Every kit counts against the weekly cap (case kits and topic kits alike), failed ones don't.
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
    where k.practice_id = p_practice_id and k.created_at >= s.week_start and k.status <> 'failed'
  )
  select case when private.is_member(p_practice_id) or private.is_platform_admin() or (select auth.uid()) is null then
    jsonb_build_object('cap', s.cap, 'used', u.used, 'remaining', greatest(s.cap - u.used, 0), 'paused', s.paused, 'week_start', s.week_start,
                       'resets_at', s.week_start + interval '7 days')
  end
  from s, u;
$$;

/**
 * The only way a kit is created. Under a per-practice transaction lock it checks, in order:
 * pipeline paused → weekly cap → (for a case) the consent gate and that the case is ready and has
 * no live kit. Then it marks the case generating and inserts the kit. Errors carry a stable code
 * in the message prefix (paused: / cap_reached: / consent: / not_ready:) for the app to show.
 */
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
    if c.is_clinical and c.consent_status <> 'recorded' then
      raise exception 'consent: Waiting for patient consent' using errcode = 'P0001';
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

-- Founder edits caps; practices read them (already granted select).
