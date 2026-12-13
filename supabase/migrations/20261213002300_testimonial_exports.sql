-- Testimonial video studio. Patient videos are edited in the browser and never stored here: this table
-- is the evidence trail (who exported which patient's testimonial, where to, under which consent).
-- An export is allowed only for an owner/clinician, for a clinical case whose ledger consent is active,
-- covers the channel, and includes identifiable (full-face) use.

create table public.testimonial_exports (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  case_id uuid not null references public.clinical_cases (id) on delete restrict,
  channel text not null check (channel in ('social', 'web', 'in_practice')),
  layout text not null check (layout in ('portrait', 'square', 'landscape')),
  seconds numeric(6, 1) not null check (seconds > 0 and seconds <= 600),
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  consent_hash text,
  genuine_attested boolean not null check (genuine_attested),
  actor uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index testimonial_exports_case on public.testimonial_exports (case_id, created_at desc);

create trigger testimonial_exports_audit after insert or update or delete on public.testimonial_exports
  for each row execute function audit.capture();

-- Append-only evidence.
create or replace function private.testimonial_exports_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'testimonial exports are append-only';
end $$;
create trigger testimonial_exports_no_change before update or delete on public.testimonial_exports
  for each row execute function private.testimonial_exports_immutable();
create trigger testimonial_exports_no_truncate before truncate on public.testimonial_exports
  for each statement execute function private.testimonial_exports_immutable();

alter table public.testimonial_exports enable row level security;
grant select on public.testimonial_exports to authenticated;
create policy "testimonial exports: members and founder read" on public.testimonial_exports for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

-- Why a testimonial can't be exported for this channel right now (null = allowed).
create or replace function private.testimonial_block(p_case_id uuid, p_channel text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  c record;
  s jsonb;
begin
  select id, is_clinical into c from public.clinical_cases where id = p_case_id;
  if c.id is null then return 'Choose the patient this testimonial belongs to.'; end if;
  if not c.is_clinical then return 'Testimonials must be linked to a patient case, not a team or lifestyle album.'; end if;
  s := private.case_consent(p_case_id);
  if not coalesce((s ->> 'active')::boolean, false) then
    return case s ->> 'state' when 'revoked' then 'This patient has withdrawn consent.' when 'expired' then 'This patient''s consent has expired.' else 'Record this patient''s consent first.' end;
  end if;
  if not coalesce((s ->> 'full_face')::boolean, false) then
    return 'This patient''s consent doesn''t cover showing their face. Record consent that includes identifiable images.';
  end if;
  if not (coalesce(s -> 'channels', '[]'::jsonb) ? p_channel) then
    return 'This patient''s consent doesn''t cover this channel.';
  end if;
  return null;
end $$;

create or replace function public.testimonial_check(p_case_id uuid, p_channel text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_practice uuid;
begin
  select practice_id into v_practice from public.clinical_cases where id = p_case_id;
  if v_practice is null or not private.has_role(v_practice, array['owner', 'clinician', 'marketing']::public.practice_role[]) then
    return 'Choose the patient this testimonial belongs to.';
  end if;
  return private.testimonial_block(p_case_id, p_channel);
end $$;

create or replace function public.record_testimonial_export(
  p_case_id uuid, p_channel text, p_layout text, p_seconds numeric, p_source_sha256 text, p_genuine boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c record;
  v_uid uuid := auth.uid();
  v_block text;
  v_id uuid;
begin
  select id, practice_id into c from public.clinical_cases where id = p_case_id;
  if c.id is null or v_uid is null or not private.has_role(c.practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'Only the practice owner or a clinician can export patient testimonials.';
  end if;
  if not coalesce(p_genuine, false) then
    raise exception 'Confirm the testimonial is genuine and unedited in what it shows.';
  end if;
  v_block := private.testimonial_block(p_case_id, p_channel);
  if v_block is not null then raise exception '%', v_block; end if;
  insert into public.testimonial_exports (practice_id, case_id, channel, layout, seconds, source_sha256, consent_hash, genuine_attested, actor)
  values (c.practice_id, c.id, p_channel, p_layout, p_seconds, lower(p_source_sha256), private.case_consent(c.id) ->> 'hash', true, v_uid)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function private.testimonial_block(uuid, text) from public;
revoke all on function public.testimonial_check(uuid, text) from public, anon;
revoke all on function public.record_testimonial_export(uuid, text, text, numeric, text, boolean) from public, anon;
grant execute on function public.testimonial_check(uuid, text) to authenticated;
grant execute on function public.record_testimonial_export(uuid, text, text, numeric, text, boolean) to authenticated;
