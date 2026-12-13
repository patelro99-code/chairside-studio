-- 1) Testimonials without "adding a patient" first: one RPC creates the patient's case and records their
--    consent in a single step from the Video studio. Team videos and videos with nobody in them need no
--    patient case, only an attestation.
-- 2) Arc's own illustrative photography (free-licence library and AI-generated images) for generic adverts.
--    Illustrative images are never patients and never results: they can't join a clinical case, can't be
--    before/after, and are excluded from patient-consent checks.

-- ---------------------------------------------------------------- 1. Testimonials
alter table public.testimonial_exports
  add column subject text not null default 'patient' check (subject in ('patient', 'team', 'nobody')),
  alter column case_id drop not null;
alter table public.testimonial_exports
  add constraint testimonial_subject_case check ((subject = 'patient') = (case_id is not null));

-- Creates a patient case for a testimonial and records the patient's consent (always identifiable use).
create or replace function public.quick_testimonial_consent(
  p_practice_id uuid,
  p_first_name text,
  p_treatment text,
  p_channels text[],
  p_signed_on date,
  p_expires_on date default null,
  p_document_sha256 text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_case uuid;
  v_name text := nullif(btrim(coalesce(p_first_name, '')), '');
begin
  if v_uid is null or not private.has_role(p_practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'Only the practice owner or a clinician can record a patient''s consent.' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 30 then
    raise exception 'Add the patient''s first name.' using errcode = 'check_violation';
  end if;
  insert into public.clinical_cases (practice_id, case_type, classified_by, title, status)
  values (p_practice_id, 'unclassified', 'manual', left('Testimonial: ' || v_name || coalesce(' · ' || nullif(btrim(p_treatment), ''), ''), 200), 'collecting')
  returning id into v_case;
  perform public.record_case_consent(v_case, p_channels, true, p_signed_on, p_expires_on, p_document_sha256, 'arc-testimonial-v1', false);
  return v_case;
end $$;

drop function if exists public.record_testimonial_export(uuid, text, text, numeric, text, boolean);
create or replace function public.record_testimonial_export(
  p_practice_id uuid, p_subject text, p_case_id uuid, p_channel text, p_layout text, p_seconds numeric, p_source_sha256 text, p_genuine boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_practice uuid := p_practice_id;
  v_block text;
  v_id uuid;
begin
  if p_subject not in ('patient', 'team', 'nobody') then raise exception 'Say who is in this video.'; end if;
  if p_subject = 'patient' then
    select practice_id into v_practice from public.clinical_cases where id = p_case_id;
    if v_practice is null or v_practice <> p_practice_id then raise exception 'Choose the patient this testimonial belongs to.'; end if;
    if v_uid is null or not private.has_role(v_practice, array['owner', 'clinician']::public.practice_role[]) then
      raise exception 'Only the practice owner or a clinician can export patient testimonials.';
    end if;
  elsif v_uid is null or not private.has_role(v_practice, array['owner', 'clinician', 'marketing']::public.practice_role[]) then
    raise exception 'Only members of this practice can export its videos.';
  end if;
  if not coalesce(p_genuine, false) then
    raise exception '%', case p_subject when 'patient' then 'Confirm the testimonial is genuine and unedited in what it shows.'
      when 'team' then 'Confirm everyone shown agreed to appear.' else 'Confirm nobody can be identified in this video.' end;
  end if;
  if p_subject = 'patient' then
    v_block := private.testimonial_block(p_case_id, p_channel);
    if v_block is not null then raise exception '%', v_block; end if;
  end if;
  insert into public.testimonial_exports (practice_id, subject, case_id, channel, layout, seconds, source_sha256, consent_hash, genuine_attested, actor)
  values (v_practice, p_subject, case when p_subject = 'patient' then p_case_id end, p_channel, p_layout, p_seconds, lower(p_source_sha256),
          case when p_subject = 'patient' then private.case_consent(p_case_id) ->> 'hash' end, true, v_uid)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.quick_testimonial_consent(uuid, text, text, text[], date, date, text) from public, anon;
revoke all on function public.record_testimonial_export(uuid, text, uuid, text, text, numeric, text, boolean) from public, anon;
grant execute on function public.quick_testimonial_consent(uuid, text, text, text[], date, date, text) to authenticated;
grant execute on function public.record_testimonial_export(uuid, text, uuid, text, text, numeric, text, boolean) to authenticated;

-- ---------------------------------------------------------------- 2. Illustrative library
alter table public.media_assets drop constraint if exists media_assets_source_check;
alter table public.media_assets add constraint media_assets_source_check
  check (source in ('upload', 'dropbox', 'google_drive', 'onedrive', 'icloud', 'adobe', 'sandbox', 'arc_library', 'ai_generated'));
alter table public.media_assets
  add column illustrative boolean not null default false,
  add column licence jsonb;
alter table public.media_assets add constraint illustrative_is_library
  check (illustrative = (source in ('arc_library', 'ai_generated')));
alter table public.media_assets add constraint illustrative_not_clinical
  check (not illustrative or (bucket = 'clinical-media' and not clinical_lock and vault_patient_id is null));

-- Illustrative images can never be filed into a patient case (so never before/after or a "result").
create or replace function private.cases_no_illustrative()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.media_assets
     where illustrative and id = any (new.before_asset_ids || new.after_asset_ids || new.other_asset_ids)
  ) then
    raise exception 'Library and AI images are illustrations, not patient photos, so they can''t be added to a case.';
  end if;
  return new;
end $$;
create trigger clinical_cases_no_illustrative before insert or update of before_asset_ids, after_asset_ids, other_asset_ids on public.clinical_cases
  for each row execute function private.cases_no_illustrative();

-- AI image allowances are counted server-side from media_assets (source = ai_generated) per London month.
