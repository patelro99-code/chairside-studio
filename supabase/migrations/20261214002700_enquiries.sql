-- Phase 1 of the revenue OS RFC: attribution tags, treatment landing pages, enquiries and the
-- weekly check-in. Idempotent. Lists mirror packages/content/src/funnel.ts.
--
-- Privacy: enquiry contact details live only in public.enquiry_contacts, sealed by the app with a
-- per-practice key, readable by no signed-in role, never audited, and deleted on erasure.
-- Everything else (tags, stage, treatment) carries no personal data and survives erasure.

-- ---------------------------------------------------------------- practice contact details
alter table public.practices
  add column if not exists public_phone text check (public_phone ~ '^[0-9 +()-]{7,20}$');

-- ---------------------------------------------------------------- attribution tags on links
alter table public.short_links
  add column if not exists kit_id uuid references public.campaign_kits (id) on delete set null,
  add column if not exists format text,
  add column if not exists treatment_category text,
  add column if not exists hook_angle text,
  add column if not exists speaker_role text;

do $$ begin
  alter table public.short_links add constraint short_links_format_check
    check (format in ('social_post', 'carousel', 'story', 'reel', 'tv_video', 'leaflet', 'newsletter', 'gbp_post', 'follow_up_email', 'landing_page'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.short_links add constraint short_links_treatment_check
    check (treatment_category in ('implants', 'clear_aligners', 'bonding', 'veneers', 'whitening', 'hygiene', 'general'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.short_links add constraint short_links_hook_check
    check (hook_angle in ('education', 'myth_buster', 'nervous_patient', 'cost_finance', 'suitability', 'maintenance', 'case_spotlight', 'seasonal'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.short_links add constraint short_links_speaker_check
    check (speaker_role in ('dentist', 'dental_nurse', 'hygienist', 'dental_therapist', 'practice'));
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- treatment landing pages
create table if not exists public.landing_pages (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  slug text not null unique check (slug ~ '^[23456789a-km-np-z]{6,12}$'),
  treatment text not null check (treatment in ('implants', 'clear_aligners', 'bonding', 'veneers', 'whitening', 'hygiene', 'general')),
  kit_id uuid references public.campaign_kits (id) on delete set null,
  content jsonb not null,
  compliance jsonb not null default '{}',
  compliance_passed boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint landing_approved_needs_pass check (status <> 'approved' or (compliance_passed and approved_by is not null)),
  -- Testimonials never appear on treatment pages (example testimonials arrive in Phase 3, locked out).
  constraint landing_no_testimonials check (not (content ? 'testimonials'))
);
create index if not exists landing_pages_practice on public.landing_pages (practice_id, created_at desc);

create or replace function private.landing_page_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
begin
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved'
     and (new.content is distinct from old.content or new.treatment is distinct from old.treatment) then
    raise exception 'An approved page cannot be edited; return it to draft first' using errcode = 'check_violation';
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    if not exists (
      select 1 from public.practice_members m
      where m.practice_id = new.practice_id and m.user_id = new.approved_by and m.role in ('owner', 'clinician')
    ) then
      raise exception 'Treatment pages must be approved by a clinician or the owner of this practice' using errcode = 'check_violation';
    end if;
    select nhs_status, public_phone into p from public.practices where id = new.practice_id;
    if p.nhs_status is null then
      raise exception 'Set whether the practice is NHS, private or both before publishing a treatment page' using errcode = 'check_violation';
    end if;
    if p.public_phone is null then
      raise exception 'Add the practice phone number first: the emergency notice on every page needs it' using errcode = 'check_violation';
    end if;
    new.approved_at := now();
  end if;
  if new.status = 'draft' then
    new.approved_by := null; new.approved_at := null;
  end if;
  return new;
end $$;
drop trigger if exists landing_pages_guard on public.landing_pages;
create trigger landing_pages_guard before insert or update on public.landing_pages
  for each row execute function private.landing_page_guard();

-- ---------------------------------------------------------------- enquiries
create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  landing_page_id uuid references public.landing_pages (id) on delete set null,
  short_link_id uuid references public.short_links (id) on delete set null,
  channel text not null default 'direct' check (channel in ('qr', 'link', 'direct')),
  kit_id uuid references public.campaign_kits (id) on delete set null,
  format text,
  hook_angle text,
  speaker_role text,
  treatment_interest text not null check (treatment_interest in ('implants', 'clear_aligners', 'bonding', 'veneers', 'whitening', 'hygiene', 'general')),
  preferred_contact_window text not null check (preferred_contact_window in ('morning', 'afternoon', 'evening', 'any')),
  existing_patient boolean not null,
  contact_consent_at timestamptz not null,
  stage text not null default 'new'
    check (stage in ('new', 'contacted', 'consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started', 'no_show', 'not_proceeding')),
  last_event_at timestamptz not null default now(),
  erased_at timestamptz,
  erase_reason text check (erase_reason in ('retention', 'practice')),
  created_at timestamptz not null default now()
);
create index if not exists enquiries_practice on public.enquiries (practice_id, created_at desc);
create index if not exists enquiries_open on public.enquiries (practice_id, stage) where erased_at is null;

create table if not exists public.enquiry_contacts (
  enquiry_id uuid primary key references public.enquiries (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,
  sealed text not null check (char_length(sealed) between 20 and 4000),
  created_at timestamptz not null default now()
);

create table if not exists public.enquiry_events (
  id bigint generated always as identity primary key,
  enquiry_id uuid not null references public.enquiries (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,
  from_stage text,
  to_stage text not null check (to_stage in ('new', 'contacted', 'consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started', 'no_show', 'not_proceeding', 'erased')),
  actor uuid references auth.users (id) on delete set null,
  reason text check (char_length(reason) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists enquiry_events_enquiry on public.enquiry_events (enquiry_id, id);

-- The stage rule, mirrored by canMoveEnquiry() in packages/content/src/funnel.ts.
create or replace function private.enquiry_move_ok(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_from = p_to then false
    when p_to = 'erased' then true
    when p_from in ('treatment_started', 'not_proceeding') then false
    when p_to = 'not_proceeding' then true
    when p_to = 'no_show' then p_from in ('new', 'contacted', 'consult_booked')
    when p_from = 'no_show' then p_to in ('consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started')
    else array_position(array['new', 'contacted', 'consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started'], p_to)
       > array_position(array['new', 'contacted', 'consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started'], p_from)
  end
$$;

create or replace function private.enquiry_event_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
begin
  select id, practice_id, stage, erased_at into e from public.enquiries where id = new.enquiry_id for update;
  if e.id is null then
    raise exception 'Enquiry not found' using errcode = 'check_violation';
  end if;
  new.practice_id := e.practice_id;
  if new.to_stage = 'new' then
    if exists (select 1 from public.enquiry_events x where x.enquiry_id = e.id) then
      raise exception 'An enquiry is created only once' using errcode = 'check_violation';
    end if;
    new.from_stage := null;
    return new;
  end if;
  if e.erased_at is not null then
    raise exception 'This enquiry has been erased' using errcode = 'check_violation';
  end if;
  new.from_stage := e.stage;
  if not private.enquiry_move_ok(e.stage, new.to_stage) then
    raise exception 'An enquiry cannot move from % to %', e.stage, new.to_stage using errcode = 'check_violation';
  end if;
  if new.to_stage = 'erased' then
    -- Contact details go; tags, treatment and stage stay for anonymous counts.
    delete from public.enquiry_contacts where enquiry_id = e.id;
    update public.enquiries
       set erased_at = now(), erase_reason = case when new.actor is null then 'retention' else 'practice' end, last_event_at = now()
     where id = e.id;
  else
    update public.enquiries set stage = new.to_stage, last_event_at = now() where id = e.id;
  end if;
  return new;
end $$;
drop trigger if exists enquiry_events_apply on public.enquiry_events;
create trigger enquiry_events_apply before insert on public.enquiry_events
  for each row execute function private.enquiry_event_apply();

-- Append-only. A delete is refused while its enquiry exists (a practice deletion still cascades).
create or replace function private.enquiry_events_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' or exists (select 1 from public.enquiries where id = old.enquiry_id) then
    raise exception 'Enquiry history is append-only' using errcode = 'check_violation';
  end if;
  return old;
end $$;
drop trigger if exists enquiry_events_immutable on public.enquiry_events;
create trigger enquiry_events_immutable before update or delete on public.enquiry_events
  for each row execute function private.enquiry_events_append_only();

-- Stage, treatment and erasure columns change only through events.
create or replace function private.enquiries_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_trigger_depth() <= 1 and (
       new.stage is distinct from old.stage or new.erased_at is distinct from old.erased_at
    or new.practice_id is distinct from old.practice_id or new.treatment_interest is distinct from old.treatment_interest) then
    raise exception 'Enquiry stage changes only through its history' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists enquiries_guard on public.enquiries;
create trigger enquiries_guard before update on public.enquiries
  for each row execute function private.enquiries_guard();

-- Public submission, called by the server with the service role after sealing the contact.
create or replace function public.submit_enquiry(
  p_id uuid,
  p_page_slug text,
  p_link_slug text,
  p_channel text,
  p_treatment text,
  p_window text,
  p_existing boolean,
  p_sealed text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  pg record;
  l record;
begin
  select id, practice_id, treatment, kit_id into pg from public.landing_pages where slug = p_page_slug and status = 'approved';
  if pg.id is null then
    raise exception 'This page is not available' using errcode = 'check_violation';
  end if;
  -- Spam brake: at most 30 enquiries an hour through one page.
  if (select count(*) from public.enquiries where landing_page_id = pg.id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many enquiries right now; please call the practice' using errcode = 'check_violation';
  end if;
  select null::uuid as id, null::uuid as kit_id, null::text as format, null::text as hook_angle, null::text as speaker_role into l;
  if p_link_slug is not null and p_link_slug ~ '^[23456789a-km-np-z]{5,12}$' then
    select id, kit_id, format, hook_angle, speaker_role into l
      from public.short_links where slug = p_link_slug and practice_id = pg.practice_id and disabled_at is null;
  end if;
  insert into public.enquiries (id, practice_id, landing_page_id, short_link_id, channel, kit_id, format, hook_angle, speaker_role,
                                treatment_interest, preferred_contact_window, existing_patient, contact_consent_at)
  values (p_id, pg.practice_id, pg.id, l.id,
          case when l.id is null then 'direct' when p_channel = 'qr' then 'qr' else 'link' end,
          coalesce(l.kit_id, pg.kit_id), l.format, l.hook_angle, l.speaker_role,
          coalesce(nullif(p_treatment, ''), pg.treatment), p_window, p_existing, now());
  insert into public.enquiry_contacts (enquiry_id, practice_id, sealed) values (p_id, pg.practice_id, p_sealed);
  insert into public.enquiry_events (enquiry_id, practice_id, to_stage, reason) values (p_id, pg.practice_id, 'new', 'form');
  return p_id;
end $$;
revoke all on function public.submit_enquiry(uuid, text, text, text, text, text, boolean, text) from public, anon, authenticated;

-- The weekly check-in and any correction: anyone on the practice team who handles marketing.
create or replace function public.record_enquiry_stage(p_enquiry_id uuid, p_to text, p_reason text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_practice uuid;
  v_uid uuid := auth.uid();
begin
  select practice_id into v_practice from public.enquiries where id = p_enquiry_id;
  if v_practice is null or v_uid is null or not private.has_role(v_practice, array['owner', 'clinician', 'marketing']::public.practice_role[]) then
    raise exception 'You can''t update this enquiry' using errcode = '42501';
  end if;
  if p_to = 'new' then
    raise exception 'An enquiry is created only once' using errcode = 'check_violation';
  end if;
  insert into public.enquiry_events (enquiry_id, practice_id, to_stage, actor, reason)
  values (p_enquiry_id, v_practice, p_to, v_uid, nullif(left(trim(coalesce(p_reason, '')), 200), ''));
  return p_to;
end $$;
revoke all on function public.record_enquiry_stage(uuid, text, text) from public, anon;
grant execute on function public.record_enquiry_stage(uuid, text, text) to authenticated;

-- Retention: contact erased 60 days after a closed outcome, 180 days after the last event if open.
create or replace function public.sweep_enquiry_retention()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select id, practice_id from public.enquiries
     where erased_at is null and (
       (stage in ('treatment_started', 'not_proceeding') and last_event_at < now() - interval '60 days')
       or (stage not in ('treatment_started', 'not_proceeding') and last_event_at < now() - interval '180 days'))
     for update skip locked
  loop
    insert into public.enquiry_events (enquiry_id, practice_id, to_stage, reason) values (r.id, r.practice_id, 'erased', 'retention');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.sweep_enquiry_retention() from public, anon, authenticated;

-- ---------------------------------------------------------------- treatment values (owner only)
create table if not exists public.treatment_values (
  practice_id uuid not null references public.practices (id) on delete cascade,
  treatment text not null check (treatment in ('implants', 'clear_aligners', 'bonding', 'veneers', 'whitening', 'hygiene', 'general')),
  typical_value_pence integer not null check (typical_value_pence between 0 and 10000000),
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (practice_id, treatment)
);

-- ---------------------------------------------------------------- weekly summary
create or replace view public.value_summaries with (security_invoker = true) as
with links as (
  select practice_id, (date_trunc('week', occurred_at at time zone 'Europe/London'))::date as week_start,
         count(*) filter (where channel = 'qr')::int as scans, count(*) filter (where channel = 'link')::int as clicks
  from public.link_events where device <> 'bot'
  group by 1, 2
), enq as (
  select e.practice_id, (date_trunc('week', e.created_at at time zone 'Europe/London'))::date as week_start,
         count(*)::int as enquiries,
         count(*) filter (where e.stage in ('consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started', 'no_show'))::int as booked,
         count(*) filter (where e.stage = 'treatment_started')::int as started,
         count(*) filter (where e.stage = 'not_proceeding')::int as not_proceeding,
         count(*) filter (where e.stage in ('new', 'contacted') and e.erased_at is null and e.created_at < now() - interval '7 days')::int as unlogged,
         sum(tv.typical_value_pence) filter (where e.stage in ('consult_booked', 'consult_attended', 'treatment_accepted', 'treatment_started'))::bigint as pipeline_pence
  from public.enquiries e
  left join public.treatment_values tv on tv.practice_id = e.practice_id and tv.treatment = e.treatment_interest
  group by 1, 2
)
select coalesce(l.practice_id, q.practice_id) as practice_id,
       coalesce(l.week_start, q.week_start) as week_start,
       coalesce(l.scans, 0) as scans, coalesce(l.clicks, 0) as clicks,
       coalesce(q.enquiries, 0) as enquiries, coalesce(q.booked, 0) as booked, coalesce(q.started, 0) as started,
       coalesce(q.not_proceeding, 0) as not_proceeding, coalesce(q.unlogged, 0) as unlogged, q.pipeline_pence
from links l full outer join enq q on q.practice_id = l.practice_id and q.week_start = l.week_start;

-- ---------------------------------------------------------------- housekeeping, audit, RLS
drop trigger if exists landing_pages_updated on public.landing_pages;
create trigger landing_pages_updated before update on public.landing_pages for each row execute function private.set_updated_at();
drop trigger if exists landing_pages_audit on public.landing_pages;
create trigger landing_pages_audit after insert or update or delete on public.landing_pages for each row execute function audit.capture();
drop trigger if exists enquiries_audit on public.enquiries;
create trigger enquiries_audit after insert or update or delete on public.enquiries for each row execute function audit.capture();
drop trigger if exists enquiry_events_audit on public.enquiry_events;
create trigger enquiry_events_audit after insert on public.enquiry_events for each row execute function audit.capture();
drop trigger if exists treatment_values_audit on public.treatment_values;
create trigger treatment_values_audit after insert or update or delete on public.treatment_values for each row execute function audit.capture();
-- No audit trigger on enquiry_contacts: the audit log is permanent and must never hold contact details.

alter table public.landing_pages enable row level security;
alter table public.enquiries enable row level security;
alter table public.enquiry_contacts enable row level security;
alter table public.enquiry_events enable row level security;
alter table public.treatment_values enable row level security;
revoke all on public.landing_pages, public.enquiries, public.enquiry_contacts, public.enquiry_events, public.treatment_values from anon, authenticated;
revoke all on public.value_summaries from anon;

grant select on public.landing_pages, public.enquiries, public.enquiry_events to authenticated;
drop policy if exists "landing pages: members read" on public.landing_pages;
create policy "landing pages: members read" on public.landing_pages for select to authenticated using (private.is_member(practice_id) or private.is_platform_admin());
drop policy if exists "enquiries: members read" on public.enquiries;
create policy "enquiries: members read" on public.enquiries for select to authenticated using (private.is_member(practice_id));
drop policy if exists "enquiry events: members read" on public.enquiry_events;
create policy "enquiry events: members read" on public.enquiry_events for select to authenticated using (private.is_member(practice_id));

grant select, insert, update, delete on public.treatment_values to authenticated;
drop policy if exists "treatment values: owner only" on public.treatment_values;
create policy "treatment values: owner only" on public.treatment_values for all to authenticated
  using (private.has_role(practice_id, array['owner']::public.practice_role[]))
  with check (private.has_role(practice_id, array['owner']::public.practice_role[]));
grant select on public.value_summaries to authenticated;
