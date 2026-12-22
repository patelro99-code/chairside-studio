-- Sign-off and legal notices, enforced here so no screen, server action or script can skip them.
--   * An approval belongs to one exact draft (a fingerprint). Change the draft and the approval is gone.
--   * Patient cases, clinical claims and offers need a named owner or clinician, from their own session.
--   * Amber and red need a signed declaration for that exact draft. Red can never be posted.
--   * Consent for patient images, AI-made "results" and invented reviews can't be signed away.
-- No existing data is deleted.

-- ---------------------------------------------------------------- fingerprints
create or replace function private.content_draft(i public.content_items)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'format', i.format, 'paper_size', i.paper_size, 'topic', i.topic, 'audience', i.audience, 'category', i.category,
    'body', i.body, 'media_asset_ids', to_jsonb(i.media_asset_ids), 'clinician_ids', to_jsonb(i.clinician_ids),
    'short_link_id', i.short_link_id, 'override_theme', i.override_theme, 'theme_override', i.theme_override,
    'aesthetic', i.aesthetic, 'edited_export_paths', to_jsonb(i.edited_export_paths), 'edited_via', i.edited_via, 'case_id', i.case_id)
$$;

create or replace function private.fingerprint(d jsonb)
returns text language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(d::text, 'UTF8')), 'hex') $$;

-- ---------------------------------------------------------------- what was checked, and what was approved
alter table public.content_items
  add column if not exists notice_rating text check (notice_rating in ('green', 'amber', 'red')),
  add column if not exists signoff_reasons text[],
  add column if not exists checked_fingerprint text,
  add column if not exists checked_region text,
  add column if not exists checked_at timestamptz,
  add column if not exists approved_fingerprint text,
  add column if not exists approved_via text check (approved_via in ('person', 'autopilot'));

alter table public.landing_pages
  add column if not exists notice_rating text check (notice_rating in ('green', 'amber', 'red')),
  add column if not exists checked_fingerprint text,
  add column if not exists checked_region text;

-- ---------------------------------------------------------------- settings only Arc's owner can change
create table if not exists public.notice_declarations (
  id int generated always as identity primary key,
  button_label text not null check (char_length(button_label) between 4 and 60),
  body text not null check (char_length(body) between 40 and 2000),
  legal_status text not null default 'draft' check (legal_status in ('draft', 'solicitor_approved')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
insert into public.notice_declarations (button_label, body)
select 'Sign and take responsibility',
  'I am authorised to sign for [practice]. I have read this notice and the rule it links to. The practice is the advertiser. It has taken its own advice where needed and accepts responsibility for this advert, including any complaint, claim or cost it causes. I understand that Arc has not approved this advert as lawful.'
where not exists (select 1 from public.notice_declarations);

-- 'publish' is deliberately not an allowed value: it stays locked until a future migration adds it.
create table if not exists public.notice_region_policy (
  region text primary key check (region in ('global', 'uk', 'eu', 'br', 'us', 'au')),
  red_policy text not null default 'export' check (red_policy in ('block', 'export')),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.notice_region_policy (region) select unnest(array['global', 'uk', 'eu', 'br', 'us', 'au']) on conflict do nothing;

-- A practice can only add a block; there is no column that could loosen Arc's rule.
create table if not exists public.practice_notice_policy (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  block_red boolean not null default false,
  block_amber boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- the record of every decision
create table if not exists public.notice_decisions (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  practice_id uuid not null references public.practices (id) on delete cascade,
  item_id uuid references public.content_items (id) on delete cascade,
  page_id uuid references public.landing_pages (id) on delete cascade,
  kind text not null check (kind in ('signed', 'switched', 'withdrawn')),
  rating text not null check (rating in ('green', 'amber', 'red')),
  region text not null,
  fingerprint text not null,
  draft jsonb not null,
  notices jsonb not null,
  declaration_id int references public.notice_declarations (id) on delete restrict,
  declaration_text text,
  signer uuid references auth.users (id) on delete set null,
  signer_name text check (char_length(signer_name) between 3 and 120),
  supersedes uuid references public.notice_decisions (id) on delete cascade,
  reason text check (char_length(reason) <= 300),
  created_at timestamptz not null default now(),
  constraint notice_decision_subject check (num_nonnulls(item_id, page_id) = 1),
  constraint notice_decision_signed check (kind <> 'signed' or (declaration_id is not null and declaration_text is not null and signer_name is not null and rating <> 'green'))
);
create index if not exists notice_decisions_item on public.notice_decisions (item_id, seq desc);
create index if not exists notice_decisions_page on public.notice_decisions (page_id, seq desc);
create index if not exists notice_decisions_practice on public.notice_decisions (practice_id, seq desc);

create or replace function private.notice_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Only a practice's own removal may take its records with it.
  if tg_op = 'DELETE' and tg_table_name = 'notice_decisions' and not exists (select 1 from public.practices p where p.id = old.practice_id) then return old; end if;
  raise exception 'Legal notice records are append-only: record a new decision instead' using errcode = 'insufficient_privilege';
end $$;
drop trigger if exists notice_decisions_append_only on public.notice_decisions;
create trigger notice_decisions_append_only before update or delete on public.notice_decisions for each row execute function private.notice_append_only();
drop trigger if exists notice_decisions_no_truncate on public.notice_decisions;
create trigger notice_decisions_no_truncate before truncate on public.notice_decisions for each statement execute function private.notice_append_only();
drop trigger if exists notice_declarations_append_only on public.notice_declarations;
create trigger notice_declarations_append_only before update or delete on public.notice_declarations for each row execute function private.notice_append_only();
drop trigger if exists notice_declarations_no_truncate on public.notice_declarations;
create trigger notice_declarations_no_truncate before truncate on public.notice_declarations for each statement execute function private.notice_append_only();

drop trigger if exists notice_declarations_audit on public.notice_declarations;
create trigger notice_declarations_audit after insert on public.notice_declarations for each row execute function audit.capture();
drop trigger if exists notice_region_policy_audit on public.notice_region_policy;
create trigger notice_region_policy_audit after insert or update or delete on public.notice_region_policy for each row execute function audit.capture();
drop trigger if exists practice_notice_policy_audit on public.practice_notice_policy;
create trigger practice_notice_policy_audit after insert or update or delete on public.practice_notice_policy for each row execute function audit.capture();
drop trigger if exists notice_decisions_audit on public.notice_decisions;
create trigger notice_decisions_audit after insert on public.notice_decisions for each row execute function audit.capture();

alter table public.notice_declarations enable row level security;
alter table public.notice_region_policy enable row level security;
alter table public.practice_notice_policy enable row level security;
alter table public.notice_decisions enable row level security;
revoke all on public.notice_declarations, public.notice_region_policy, public.practice_notice_policy, public.notice_decisions from anon, authenticated;
-- The app's server key can read these but never write them: writes go through the functions below.
revoke insert, update, delete, truncate on public.notice_declarations, public.notice_region_policy, public.practice_notice_policy, public.notice_decisions from service_role;
grant select on public.notice_declarations, public.notice_region_policy, public.practice_notice_policy, public.notice_decisions to authenticated, service_role;
drop policy if exists "declarations: signed-in read" on public.notice_declarations;
create policy "declarations: signed-in read" on public.notice_declarations for select to authenticated using (true);
drop policy if exists "region policy: signed-in read" on public.notice_region_policy;
create policy "region policy: signed-in read" on public.notice_region_policy for select to authenticated using (true);
drop policy if exists "practice policy: members read" on public.practice_notice_policy;
create policy "practice policy: members read" on public.practice_notice_policy for select to authenticated using (private.is_member(practice_id) or private.is_platform_admin());
drop policy if exists "notice decisions: members read" on public.notice_decisions;
create policy "notice decisions: members read" on public.notice_decisions for select to authenticated using (private.is_member(practice_id) or private.is_platform_admin());

-- ---------------------------------------------------------------- helpers
/** Why this rating can't be signed here (null = it can). */
create or replace function private.notice_locked(p_practice_id uuid, p_region text, p_rating text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p_rating = 'red' and coalesce((select red_policy from public.notice_region_policy where region = p_region), 'block') = 'block'
      then 'notice: Red items are blocked for this country. Edit the wording or switch to the compliant version'
    when p_rating = 'red' and exists (select 1 from public.practice_notice_policy where practice_id = p_practice_id and block_red)
      then 'notice: This practice blocks red items. Edit the wording or switch to the compliant version'
    when p_rating = 'amber' and exists (select 1 from public.practice_notice_policy where practice_id = p_practice_id and block_amber)
      then 'notice: This practice blocks amber items. Edit the wording or switch to the compliant version'
  end
$$;

/** The signature that covers this exact draft at this rating, if it hasn't been withdrawn. */
create or replace function private.valid_signature(p_item uuid, p_page uuid, p_fingerprint text, p_rating text, p_region text)
returns uuid language sql stable security definer set search_path = '' as $$
  select d.id from public.notice_decisions d
   where d.kind = 'signed' and d.fingerprint = p_fingerprint and d.region = p_region
     and (d.rating = p_rating or d.rating = 'red')
     and ((p_item is not null and d.item_id = p_item) or (p_page is not null and d.page_id = p_page))
     and not exists (select 1 from public.notice_decisions w where w.kind = 'withdrawn' and w.supersedes = d.id)
   order by d.seq desc limit 1
$$;

/** Signed in with a password in the last five minutes (Supabase records this in the token). */
create or replace function private.fresh_login()
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select max((a ->> 'timestamp')::bigint) > extract(epoch from now()) - 300
      from jsonb_array_elements(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr', '[]'::jsonb)) a
     where jsonb_typeof(a) = 'object' and a ->> 'method' = 'password'), false)
$$;

/** Decided from the case and photos themselves, not from anything the app says. */
create or replace function private.item_is_clinical(i public.content_items)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clinical_cases c where c.id = i.case_id and c.is_clinical)
      or exists (
        select 1 from public.media_assets a
         where a.id = any (i.media_asset_ids) and not a.illustrative
           and (a.bucket = 'clinical-vault' or (a.bucket = 'clinical-media' and not ('team_lifestyle' = any (coalesce(a.tags, '{}'))))))
$$;

/** Consent and photo rules that no signature can waive. Null = fine. */
create or replace function private.item_hard_block(i public.content_items)
returns text language plpgsql stable security definer set search_path = '' as $$
declare a record; r text;
begin
  if not i.compliance_passed then return 'protected: This breaks a patient-protection rule that cannot be signed away'; end if;
  if i.case_id is not null then
    r := private.consent_allows(i.case_id, private.channel_for_format(i.format));
    if r is not null then return r; end if;
  end if;
  for a in select m.*, x.id as wanted from unnest(i.media_asset_ids) x(id) left join public.media_assets m on m.id = x.id and m.practice_id = i.practice_id loop
    if a.id is null or a.deleted_at is not null then return 'protected: A photo in this design is missing or belongs to another practice'; end if;
    if a.bucket = 'clinical-vault' and not exists (select 1 from public.vault_patients p where p.id = a.vault_patient_id and p.consent_recorded_at is not null) then
      return 'consent: This photo identifies the patient and no consent is recorded';
    end if;
    if a.bucket = 'clinical-media' and not a.illustrative and a.anonymisation_status is distinct from 'confirmed' then
      return 'consent: Confirm the photo shows nothing identifying first';
    end if;
  end loop;
  return null;
end $$;

-- ---------------------------------------------------------------- designs
create or replace function private.content_signoff_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  fp text := private.fingerprint(private.content_draft(new));
  v_role public.practice_role;
  v_region text;
  v_why text;
  v_needs boolean;
begin
  if tg_op = 'INSERT' or new.compliance is distinct from old.compliance then
    -- The rating comes only from a check of this exact draft.
    new.notice_rating := case when new.compliance ->> 'rating' in ('green', 'amber', 'red') then new.compliance ->> 'rating' end;
    new.signoff_reasons := case when jsonb_typeof(new.compliance -> 'signoff') = 'array' then array(select jsonb_array_elements_text(new.compliance -> 'signoff')) end;
    new.checked_fingerprint := fp;
    new.checked_region := new.compliance ->> 'region';
    new.checked_at := now();
  else
    new.notice_rating := old.notice_rating; new.signoff_reasons := old.signoff_reasons;
    new.checked_fingerprint := old.checked_fingerprint; new.checked_region := old.checked_region; new.checked_at := old.checked_at;
  end if;

  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved' then
    if fp is distinct from old.approved_fingerprint or not new.compliance_passed or new.notice_rating is distinct from old.notice_rating
       or new.checked_region is distinct from old.checked_region then
      new.status := 'draft';  -- changed after approval: approve again
    else
      new.approved_by := old.approved_by; new.approved_at := old.approved_at; new.approved_via := old.approved_via; new.approved_fingerprint := old.approved_fingerprint;
      return new;
    end if;
  end if;

  if new.status <> 'approved' then
    new.approved_by := null; new.approved_at := null; new.approved_via := null; new.approved_fingerprint := null;
    return new;
  end if;

  -- From here on: a new approval.
  if not new.compliance_passed then return new; end if;  -- the approved_needs_pass constraint refuses it
  if new.notice_rating is null or new.signoff_reasons is null then
    raise exception 'signoff: This design has not been checked for legal notices yet' using errcode = 'check_violation';
  end if;
  if new.checked_fingerprint is distinct from fp then
    raise exception 'signoff: The design changed after it was checked; check it again' using errcode = 'check_violation';
  end if;
  select region into v_region from public.practices where id = new.practice_id;
  if new.checked_region is distinct from v_region then
    raise exception 'signoff: The practice''s country changed; check the design again' using errcode = 'check_violation';
  end if;
  v_why := private.item_hard_block(new);
  if v_why is not null then raise exception '%', v_why using errcode = 'check_violation'; end if;

  v_needs := cardinality(new.signoff_reasons) > 0 or new.notice_rating <> 'green' or private.item_is_clinical(new);
  if new.approved_by is null then
    if v_needs then
      raise exception 'signoff: A named owner or clinician must approve this' using errcode = 'check_violation';
    end if;
    -- "Team photo" may be a computer's guess, so a person always looks before a practice's own photo goes out.
    if exists (select 1 from public.media_assets a where a.id = any (new.media_asset_ids) and not a.illustrative) then
      raise exception 'signoff: A named person must approve designs that use the practice''s own photos' using errcode = 'check_violation';
    end if;
    new.approved_via := 'autopilot';
  else
    -- The approver is whoever is really signed in, never a name the server passes along.
    if auth.uid() is distinct from new.approved_by then
      raise exception 'signoff: Approval must come from the approver''s own signed-in session' using errcode = 'insufficient_privilege';
    end if;
    select role into v_role from public.practice_members where practice_id = new.practice_id and user_id = new.approved_by;
    if v_role is null then
      raise exception 'signoff: Approval must come from a member of this practice' using errcode = 'insufficient_privilege';
    end if;
    if v_needs and v_role not in ('owner', 'clinician') then
      raise exception 'signoff: Patient cases, clinical claims, offers and flagged items need the owner or a clinician' using errcode = 'insufficient_privilege';
    end if;
    new.approved_via := 'person';
  end if;

  if new.notice_rating <> 'green' then
    v_why := private.notice_locked(new.practice_id, v_region, new.notice_rating);
    if v_why is not null then raise exception '%', v_why using errcode = 'check_violation'; end if;
    if private.valid_signature(new.id, null, fp, new.notice_rating, v_region) is null then
      raise exception 'notice: This % notice needs a signature first', new.notice_rating using errcode = 'check_violation';
    end if;
  end if;
  new.approved_fingerprint := fp;
  new.approved_at := now();
  return new;
end $$;
drop trigger if exists content_items_zz_signoff on public.content_items;
create trigger content_items_zz_signoff before insert or update on public.content_items
  for each row execute function private.content_signoff_guard();

-- When an approval goes, anything waiting to be posted goes with it.
create or replace function private.content_approval_lost()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'approved' and new.status <> 'approved' then
    update public.scheduled_posts
       set status = case when provider <> 'sandbox' and provider_post_id is not null then 'cancel_pending' else 'cancelled' end,
           cancel_requested_at = now(), error = 'The design changed or its approval was withdrawn'
     where content_item_id = new.id and status in ('queued', 'publishing');
    if new.kit_id is not null and new.status <> 'archived' then
      update public.campaign_kits set status = 'approved' where id = new.kit_id and status = 'scheduled' and consent_blocked_at is null;
      update public.campaign_kits set status = 'ready_for_review' where id = new.kit_id and status = 'approved' and consent_blocked_at is null;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists content_items_approval_lost on public.content_items;
create trigger content_items_approval_lost after update on public.content_items for each row
  when (old.status = 'approved' and new.status is distinct from old.status) execute function private.content_approval_lost();

-- ---------------------------------------------------------------- posting: approved, unchanged, never red
create or replace function private.approved_caption(i public.content_items)
returns text language sql immutable set search_path = '' as $$
  select concat_ws(E'\n\n', nullif(i.body ->> 'caption', ''),
    nullif((select string_agg(h, ' ' order by n) from jsonb_array_elements_text(case when jsonb_typeof(i.body -> 'hashtags') = 'array' then i.body -> 'hashtags' else '[]' end) with ordinality x(h, n)), ''),
    nullif((select string_agg(h, ' · ' order by n) from jsonb_array_elements_text(case when jsonb_typeof(i.compliance -> 'disclosures') = 'array' then i.compliance -> 'disclosures' else '[]' end) with ordinality x(h, n)), ''))
$$;

create or replace function private.require_approved_content()
returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.content_items; v_caption text; v_why text;
begin
  if tg_op = 'UPDATE' and new.caption is not distinct from old.caption and new.content_item_id = old.content_item_id and new.practice_id = old.practice_id
     and (new.status = old.status or new.status not in ('queued', 'publishing', 'published') or (new.status = 'published' and new.provider <> 'sandbox')) then
    return new;
  end if;
  select * into i from public.content_items where id = new.content_item_id and practice_id = new.practice_id for share;
  if i.id is null or i.status <> 'approved' then
    raise exception 'only approved content can be scheduled' using errcode = 'check_violation';
  end if;
  if i.approved_fingerprint is distinct from private.fingerprint(private.content_draft(i)) then
    raise exception 'signoff: The design changed after approval' using errcode = 'check_violation';
  end if;
  if i.notice_rating is distinct from 'green' and i.notice_rating is distinct from 'amber' then
    raise exception 'notice: Arc never posts red items. Download it instead' using errcode = 'check_violation';
  end if;
  v_why := private.item_hard_block(i);
  if v_why is not null then raise exception '%', v_why using errcode = 'check_violation'; end if;
  v_caption := private.approved_caption(i);
  if new.caption is distinct from v_caption
     and not (char_length(v_caption) > char_length(new.caption) and char_length(new.caption) >= 250 and starts_with(v_caption, new.caption)) then
    raise exception 'signoff: The caption must be the approved one. Edit the design and approve it again' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists scheduled_posts_approved on public.scheduled_posts;
create trigger scheduled_posts_approved before insert or update on public.scheduled_posts for each row execute function private.require_approved_content();

/** The one gate for every download and hand-off. Null = allowed. Red is allowed only while the country and practice allow it. */
create or replace function public.content_export_check(p_practice_id uuid, p_item_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare i public.content_items; v_region text; v_why text;
begin
  select * into i from public.content_items where id = p_item_id and practice_id = p_practice_id;
  if i.id is null then return 'Design not found.'; end if;
  if i.status <> 'approved' or i.approved_fingerprint is distinct from private.fingerprint(private.content_draft(i)) then
    return 'Approve this design before downloading it.';
  end if;
  v_why := private.item_hard_block(i);
  if v_why is not null then return v_why; end if;
  select region into v_region from public.practices where id = p_practice_id;
  if i.checked_region is distinct from v_region then return 'The practice''s country changed. Approve this design again.'; end if;
  if i.notice_rating <> 'green' then
    v_why := private.notice_locked(p_practice_id, v_region, i.notice_rating);
    if v_why is not null then return v_why; end if;
    if private.valid_signature(i.id, null, i.approved_fingerprint, i.notice_rating, v_region) is null then return 'notice: The signature for this design was withdrawn'; end if;
  end if;
  return null;
end $$;
revoke all on function public.content_export_check(uuid, uuid) from public, anon, authenticated;
grant execute on function public.content_export_check(uuid, uuid) to service_role;

-- ---------------------------------------------------------------- treatment pages (public web pages)
create or replace function private.page_draft(p public.landing_pages)
returns jsonb language sql immutable set search_path = '' as $$ select jsonb_build_object('treatment', p.treatment, 'content', p.content) $$;

create or replace function private.landing_page_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p record;
  fp text := private.fingerprint(private.page_draft(new));
  v_why text;
begin
  if tg_op = 'INSERT' or new.compliance is distinct from old.compliance then
    new.notice_rating := case when new.compliance ->> 'rating' in ('green', 'amber', 'red') then new.compliance ->> 'rating' end;
    new.checked_fingerprint := fp;
    new.checked_region := new.compliance ->> 'region';
  else
    new.notice_rating := old.notice_rating; new.checked_fingerprint := old.checked_fingerprint; new.checked_region := old.checked_region;
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved' then
    if new.content is distinct from old.content or new.treatment is distinct from old.treatment then
      raise exception 'An approved page cannot be edited; return it to draft first' using errcode = 'check_violation';
    end if;
    new.approved_by := old.approved_by; new.approved_at := old.approved_at;
  end if;
  if new.status = 'approved' and new.compliance_passed and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    if new.approved_by is null or auth.uid() is distinct from new.approved_by then
      raise exception 'signoff: Approval must come from the approver''s own signed-in session' using errcode = 'insufficient_privilege';
    end if;
    if not exists (
      select 1 from public.practice_members m where m.practice_id = new.practice_id and m.user_id = new.approved_by and m.role in ('owner', 'clinician')
    ) then
      raise exception 'Treatment pages must be approved by a clinician or the owner of this practice' using errcode = 'insufficient_privilege';
    end if;
    select region, nhs_status, public_phone into p from public.practices where id = new.practice_id;
    -- NHS status is a UK question only, so other countries aren't asked for it.
    if p.region = 'uk' and p.nhs_status is null then
      raise exception 'Set whether the practice is NHS, private or both before publishing a treatment page' using errcode = 'check_violation';
    end if;
    if p.public_phone is null then
      raise exception 'Add the practice phone number first: the emergency notice on every page needs it' using errcode = 'check_violation';
    end if;
    if new.notice_rating is null or new.checked_fingerprint is distinct from fp or new.checked_region is distinct from p.region then
      raise exception 'signoff: This page has not been checked since it last changed' using errcode = 'check_violation';
    end if;
    if new.notice_rating = 'red' then
      raise exception 'notice: Arc never publishes red items. Edit the wording or switch to the compliant version' using errcode = 'check_violation';
    end if;
    if new.notice_rating = 'amber' then
      v_why := private.notice_locked(new.practice_id, p.region, 'amber');
      if v_why is not null then raise exception '%', v_why using errcode = 'check_violation'; end if;
      if private.valid_signature(null, new.id, fp, 'amber', p.region) is null then
        raise exception 'notice: This amber notice needs a signature first' using errcode = 'check_violation';
      end if;
    end if;
    new.approved_at := now();
  end if;
  if new.status = 'draft' then new.approved_by := null; new.approved_at := null; end if;
  return new;
end $$;

-- ---------------------------------------------------------------- campaigns: clinical ones need an owner or clinician again
create or replace function private.campaign_kit_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ok boolean;
begin
  if new.case_id is not null then
    select c.is_clinical into new.is_clinical from public.clinical_cases c where c.id = new.case_id and c.practice_id = new.practice_id;
    if not found then raise exception 'Case belongs to another practice' using errcode = 'check_violation'; end if;
  end if;
  if tg_op = 'UPDATE' and new.status <> old.status then
    ok := (old.status, new.status) in (
      ('generating', 'ready_for_review'), ('generating', 'failed'),
      ('ready_for_review', 'approved'), ('ready_for_review', 'generating'), ('ready_for_review', 'archived'),
      ('approved', 'scheduled'), ('approved', 'ready_for_review'), ('approved', 'archived'),
      ('scheduled', 'approved'), ('scheduled', 'archived'),
      ('failed', 'generating'), ('failed', 'archived'));
    if not ok then raise exception 'Campaign kit cannot move from % to %', old.status, new.status using errcode = 'check_violation'; end if;
    if new.status = 'ready_for_review' then new.approved_via := null; new.approved_by := null; new.approved_at := null; end if;
  end if;
  if new.status in ('approved', 'scheduled') then
    if new.approved_at is null then new.approved_at := now(); end if;
    if new.is_clinical then
      if new.approved_via is distinct from 'clinician' or not exists (
        select 1 from public.practice_members m where m.practice_id = new.practice_id and m.user_id = new.approved_by and m.role in ('owner', 'clinician')
      ) then
        raise exception 'Clinical campaigns must be approved by a clinician of this practice' using errcode = 'check_violation';
      end if;
    elsif new.approved_via is null then
      raise exception 'Approval must record who or what approved it' using errcode = 'check_violation';
    elsif new.approved_via = 'clinician' and not exists (select 1 from public.practice_members m where m.practice_id = new.practice_id and m.user_id = new.approved_by) then
      raise exception 'Approval must come from a member of this practice' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- what people can call, always as themselves
create or replace function public.approve_content_item(p_item_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare i public.content_items;
begin
  select * into i from public.content_items where id = p_item_id for update;
  if i.id is null or auth.uid() is null or not private.is_member(i.practice_id) then raise exception 'Design not found' using errcode = 'insufficient_privilege'; end if;
  if i.status = 'archived' then raise exception 'signoff: This design is archived' using errcode = 'check_violation'; end if;
  update public.content_items set status = 'approved', approved_by = auth.uid() where id = p_item_id;
  return i.notice_rating;
end $$;

create or replace function public.approve_landing_page(p_page_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_practice uuid;
begin
  select practice_id into v_practice from public.landing_pages where id = p_page_id for update;
  if v_practice is null or auth.uid() is null or not private.is_member(v_practice) then raise exception 'Page not found' using errcode = 'insufficient_privilege'; end if;
  update public.landing_pages set status = 'approved', approved_by = auth.uid() where id = p_page_id;
end $$;

/** Sign for one exact draft. Practice owner only, with a password sign-in from the last five minutes. */
create or replace function public.sign_notice(p_item_id uuid, p_page_id uuid, p_fingerprint text, p_declaration_id int, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i public.content_items; g public.landing_pages; d public.notice_declarations;
  v_practice uuid; v_name text; v_region text; v_rating text; v_checked text; v_checked_region text; v_draft jsonb; v_notices jsonb; v_why text; v_id uuid;
begin
  if num_nonnulls(p_item_id, p_page_id) <> 1 then raise exception 'Choose one item to sign for' using errcode = 'check_violation'; end if;
  if p_item_id is not null then
    select * into i from public.content_items where id = p_item_id for update;
    v_practice := i.practice_id; v_rating := i.notice_rating; v_checked := i.checked_fingerprint; v_checked_region := i.checked_region;
    v_draft := private.content_draft(i); v_notices := i.compliance;
  else
    select * into g from public.landing_pages where id = p_page_id for update;
    v_practice := g.practice_id; v_rating := g.notice_rating; v_checked := g.checked_fingerprint; v_checked_region := g.checked_region;
    v_draft := private.page_draft(g); v_notices := g.compliance;
  end if;
  if v_practice is null or auth.uid() is null or not private.has_role(v_practice, array['owner']::public.practice_role[]) then
    raise exception 'notice: Only the practice owner can sign for the practice' using errcode = 'insufficient_privilege';
  end if;
  if not private.fresh_login() then raise exception 'notice: Enter your password again to sign' using errcode = 'insufficient_privilege'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 3 then raise exception 'notice: Type your full name to sign' using errcode = 'check_violation'; end if;
  select * into d from public.notice_declarations order by id desc limit 1;
  if d.id is distinct from p_declaration_id then raise exception 'notice: The declaration was updated. Read the new wording and sign again' using errcode = 'check_violation'; end if;
  select name, region into v_name, v_region from public.practices where id = v_practice;
  if v_rating is null or v_rating = 'green' then raise exception 'notice: There is nothing to sign here' using errcode = 'check_violation'; end if;
  if v_checked is distinct from private.fingerprint(v_draft) or v_checked is distinct from p_fingerprint or v_checked_region is distinct from v_region then
    raise exception 'notice: The draft changed. Read the notice again before signing' using errcode = 'check_violation';
  end if;
  if p_item_id is not null then v_why := private.item_hard_block(i);
  elsif not g.compliance_passed then v_why := 'protected: This breaks a patient-protection rule that cannot be signed away'; end if;
  v_why := coalesce(v_why, private.notice_locked(v_practice, v_region, v_rating));
  if v_why is null and p_page_id is not null and v_rating = 'red' then v_why := 'notice: A web page can only be published, and Arc never publishes red items'; end if;
  if v_why is not null then raise exception '%', v_why using errcode = 'check_violation'; end if;
  insert into public.notice_decisions (practice_id, item_id, page_id, kind, rating, region, fingerprint, draft, notices, declaration_id, declaration_text, signer, signer_name)
  values (v_practice, p_item_id, p_page_id, 'signed', v_rating, v_region, v_checked, v_draft, v_notices, d.id, replace(d.body, '[practice]', v_name), auth.uid(), trim(p_name))
  returning id into v_id;
  return v_id;
end $$;

/** Withdraw a signature. The first record stays; the item needs approving again. */
create or replace function public.withdraw_notice(p_decision_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.notice_decisions;
begin
  select * into d from public.notice_decisions where id = p_decision_id and kind = 'signed';
  if d.id is null or auth.uid() is null or not (private.has_role(d.practice_id, array['owner']::public.practice_role[]) or d.signer = auth.uid()) or not private.is_member(d.practice_id) then
    raise exception 'notice: Only the signatory or the practice owner can withdraw this' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.notice_decisions w where w.kind = 'withdrawn' and w.supersedes = d.id) then return; end if;
  insert into public.notice_decisions (practice_id, item_id, page_id, kind, rating, region, fingerprint, draft, notices, declaration_id, declaration_text, signer, signer_name, supersedes, reason)
  values (d.practice_id, d.item_id, d.page_id, 'withdrawn', d.rating, d.region, d.fingerprint, d.draft, d.notices, d.declaration_id, d.declaration_text, auth.uid(),
          (select case when char_length(trim(full_name)) >= 3 then left(trim(full_name), 120) end from public.profiles where id = auth.uid()), d.id, left(p_reason, 300));
  update public.content_items set status = 'draft' where id = d.item_id and status = 'approved' and approved_fingerprint = d.fingerprint;
  update public.landing_pages set status = 'draft' where id = d.page_id and status = 'approved' and checked_fingerprint = d.fingerprint;
end $$;

/** Keep a record that someone switched to the compliant wording: the draft and notice as they were before. */
create or replace function public.record_notice_switch(p_item_id uuid, p_page_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.content_items; g public.landing_pages; v_practice uuid;
begin
  if p_item_id is not null then select * into i from public.content_items where id = p_item_id; v_practice := i.practice_id;
  else select * into g from public.landing_pages where id = p_page_id; v_practice := g.practice_id; end if;
  if v_practice is null or auth.uid() is null or not private.is_member(v_practice) then raise exception 'Not found' using errcode = 'insufficient_privilege'; end if;
  insert into public.notice_decisions (practice_id, item_id, page_id, kind, rating, region, fingerprint, draft, notices, signer, signer_name)
  select v_practice, p_item_id, p_page_id, 'switched', coalesce(i.notice_rating, g.notice_rating, 'green'), coalesce(i.checked_region, g.checked_region, 'global'),
         coalesce(i.checked_fingerprint, g.checked_fingerprint, ''), case when p_item_id is not null then private.content_draft(i) else private.page_draft(g) end,
         coalesce(i.compliance, g.compliance, '{}'), auth.uid(),
         (select case when char_length(trim(full_name)) >= 3 then left(trim(full_name), 120) end from public.profiles where id = auth.uid());
end $$;

-- Arc's owner only.
create or replace function public.admin_publish_declaration(p_label text, p_body text, p_solicitor_approved boolean)
returns int language plpgsql security definer set search_path = '' as $$
declare v_id int;
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can change this' using errcode = 'insufficient_privilege'; end if;
  insert into public.notice_declarations (button_label, body, legal_status, created_by)
  values (trim(p_label), trim(p_body), case when p_solicitor_approved then 'solicitor_approved' else 'draft' end, auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_set_red_policy(p_region text, p_policy text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can change this' using errcode = 'insufficient_privilege'; end if;
  if p_policy = 'publish' then raise exception 'Publishing red items is locked' using errcode = 'check_violation'; end if;
  update public.notice_region_policy set red_policy = p_policy, updated_by = auth.uid(), updated_at = now() where region = p_region;
  if not found then raise exception 'Unknown country' using errcode = 'check_violation'; end if;
end $$;

create or replace function public.admin_set_practice_region(p_practice_id uuid, p_region text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can change a practice''s country' using errcode = 'insufficient_privilege'; end if;
  update public.practices set region = p_region where id = p_practice_id;
end $$;

create or replace function public.set_practice_notice_policy(p_practice_id uuid, p_block_red boolean, p_block_amber boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role(p_practice_id, array['owner']::public.practice_role[]) then raise exception 'Only the practice owner can change this' using errcode = 'insufficient_privilege'; end if;
  insert into public.practice_notice_policy (practice_id, block_red, block_amber, updated_by) values (p_practice_id, p_block_red, p_block_amber, auth.uid())
  on conflict (practice_id) do update set block_red = excluded.block_red, block_amber = excluded.block_amber, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- A new country means different rules, and changed labels change what the public sees: approve again.
create or replace function private.approvals_void_on_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_practice uuid := case when tg_table_name = 'practices' then (to_jsonb(new) ->> 'id')::uuid else (to_jsonb(new) ->> 'practice_id')::uuid end;
begin
  update public.content_items set status = 'draft' where practice_id = v_practice and status = 'approved';
  if tg_table_name = 'practices' then update public.landing_pages set status = 'draft' where practice_id = v_practice and status = 'approved'; end if;
  return null;
end $$;
drop trigger if exists practices_region_voids on public.practices;
create trigger practices_region_voids after update on public.practices for each row when (old.region is distinct from new.region) execute function private.approvals_void_on_change();
drop trigger if exists brand_labels_void on public.practice_brand_profiles;
create trigger brand_labels_void after update on public.practice_brand_profiles for each row when ((old.label_settings, old.watermark_text, old.watermark_enabled) is distinct from (new.label_settings, new.watermark_text, new.watermark_enabled)) execute function private.approvals_void_on_change();

-- A different version of the photo is a different design, even though the draft's text didn't move.
create or replace function private.photo_change_voids()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_asset uuid := case when tg_table_name = 'media_assets' then (to_jsonb(new) ->> 'id')::uuid else (to_jsonb(new) ->> 'asset_id')::uuid end;
begin
  update public.content_items set status = 'draft' where status = 'approved' and media_asset_ids @> array[v_asset];
  return null;
end $$;
drop trigger if exists media_derivatives_void on public.media_derivatives;
create trigger media_derivatives_void after insert or update of superseded_at, storage_path on public.media_derivatives for each row execute function private.photo_change_voids();
drop trigger if exists media_assets_void on public.media_assets;
create trigger media_assets_void after update on public.media_assets for each row
  when ((old.edit_recipe, old.edited_path, old.original_path, old.deleted_at, old.illustrative, old.tags) is distinct from (new.edit_recipe, new.edited_path, new.original_path, new.deleted_at, new.illustrative, new.tags))
  execute function private.photo_change_voids();

-- The country decides which rules apply, so a practice can't pick an easier one for itself.
create or replace function private.region_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() and (auth.uid() is not null or current_setting('role', true) = 'service_role') then
    raise exception 'Only Arc''s owner can change a practice''s country' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists practices_region_guard on public.practices;
create trigger practices_region_guard before update on public.practices for each row when (old.region is distinct from new.region) execute function private.region_guard();

-- "Team photo" switches off the clinical rules for a picture, so only an owner or clinician may say so.
create or replace function private.team_tag_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and 'team_lifestyle' = any (coalesce(new.tags, '{}')) and not ('team_lifestyle' = any (coalesce(old.tags, '{}')))
     and not private.has_role(new.practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'signoff: Only the owner or a clinician can mark a photo as a team photo' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists media_assets_team_tag on public.media_assets;
create trigger media_assets_team_tag before update of tags on public.media_assets for each row execute function private.team_tag_guard();

do $$ declare f text; begin
  foreach f in array array['approve_content_item(uuid)', 'approve_landing_page(uuid)', 'sign_notice(uuid, uuid, text, int, text)', 'withdraw_notice(uuid, text)', 'record_notice_switch(uuid, uuid)',
    'admin_publish_declaration(text, text, boolean)', 'admin_set_red_policy(text, text)', 'admin_set_practice_region(uuid, text)', 'set_practice_notice_policy(uuid, boolean, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Anything approved under the 16 December rules goes back for a named sign-off. Nothing is deleted.
update public.content_items set status = 'draft' where status = 'approved' and approved_fingerprint is null;
update public.landing_pages set status = 'draft' where status = 'approved' and notice_rating is null;
