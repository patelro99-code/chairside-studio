-- Worldwide and unrestricted: regional advertising codes become suggestions (in the app), any team
-- member can approve, region is a choice the owner can change, and labels are the practice's choice.
-- Patient protections are untouched: consent for patient images (consent ledger, C2) and the
-- clinical photo lock on before/after results. Idempotent.

-- ---------------------------------------------------------------- regions
alter table public.practices drop constraint if exists practices_region_check;
alter table public.practices add constraint practices_region_check check (region in ('global', 'uk', 'eu', 'br', 'us', 'au'));
alter table public.practices alter column region set default 'global';
drop trigger if exists practices_region_immutable on public.practices;

alter table public.content_items drop constraint if exists content_items_region_check;
alter table public.content_items add constraint content_items_region_check check (region in ('global', 'uk', 'eu', 'br', 'us', 'au'));
alter table public.content_items alter column region set default 'global';

-- ---------------------------------------------------------------- labels and disclaimers
alter table public.practice_brand_profiles
  add column if not exists label_settings jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------- campaign approval: any team member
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
    if new.approved_via is null then
      raise exception 'Approval must record who or what approved it' using errcode = 'check_violation';
    end if;
    -- A person's approval must come from someone on this practice's team (any role).
    if new.approved_via = 'clinician' and not exists (
      select 1 from public.practice_members m where m.practice_id = new.practice_id and m.user_id = new.approved_by
    ) then
      raise exception 'Approval must come from a member of this practice' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- treatment pages: any team member, no regional prerequisites
create or replace function private.landing_page_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'approved'
     and (new.content is distinct from old.content or new.treatment is distinct from old.treatment) then
    raise exception 'An approved page cannot be edited; return it to draft first' using errcode = 'check_violation';
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    if not exists (select 1 from public.practice_members m where m.practice_id = new.practice_id and m.user_id = new.approved_by) then
      raise exception 'Treatment pages must be approved by a member of this practice' using errcode = 'check_violation';
    end if;
    new.approved_at := now();
  end if;
  if new.status = 'draft' then
    new.approved_by := null; new.approved_at := null;
  end if;
  return new;
end $$;
