-- Phase 0 (revenue OS RFC): live consent for photo access, explicit campaign unblock. Idempotent.

-- Live consent state for the media route. Reads the ledger, not the stored consent_status
-- (which the sweep updates only on each poll). Service role only.
create or replace function public.case_consent_active(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((private.case_consent(p_case_id) ->> 'active')::boolean, false) $$;
revoke all on function public.case_consent_active(uuid) from public, anon, authenticated;

-- Explicit unblock of a campaign blocked by withdrawal or expiry. Re-consent alone never unblocks.
alter table public.campaign_kits
  add column if not exists consent_unblocked_at timestamptz,
  add column if not exists consent_unblocked_by uuid references auth.users (id) on delete set null,
  add column if not exists consent_unblock_note text check (char_length(consent_unblock_note) <= 300);

create or replace function public.unblock_campaign_kit(p_kit_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k record;
  v_uid uuid := auth.uid();
  v_reason text;
  v_demoted int := 0;
begin
  select id, practice_id, case_id, status, consent_blocked_at into k from public.campaign_kits where id = p_kit_id for update;
  if k.id is null or v_uid is null or not private.has_role(k.practice_id, array['owner', 'clinician']::public.practice_role[]) then
    raise exception 'Only a clinician or the owner can unblock this campaign' using errcode = '42501';
  end if;
  if k.consent_blocked_at is null then
    raise exception 'This campaign is not blocked' using errcode = 'check_violation';
  end if;
  if k.status in ('failed', 'archived') then
    raise exception 'Archived or failed campaigns cannot be unblocked' using errcode = 'check_violation';
  end if;
  if k.case_id is not null then
    perform 1 from public.clinical_cases where id = k.case_id for update;
    v_reason := private.consent_allows(k.case_id, null);
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'check_violation';
    end if;
  end if;

  -- Everything approved before the block goes back for review under the new consent.
  update public.content_items set status = 'draft', approved_by = null, approved_at = null
   where kit_id = k.id and status = 'approved';
  get diagnostics v_demoted = row_count;

  if k.status = 'scheduled' then
    update public.campaign_kits set status = 'approved' where id = k.id;
  end if;
  if k.status in ('approved', 'scheduled') then
    update public.campaign_kits set status = 'ready_for_review' where id = k.id;
  end if;

  update public.campaign_kits
     set consent_blocked_at = null, consent_block_reason = null,
         consent_unblocked_at = now(), consent_unblocked_by = v_uid,
         consent_unblock_note = nullif(left(trim(coalesce(p_note, '')), 300), '')
   where id = k.id;

  return jsonb_build_object('kit_id', k.id, 'demoted_items', v_demoted);
end $$;
revoke all on function public.unblock_campaign_kit(uuid, text) from public, anon;
grant execute on function public.unblock_campaign_kit(uuid, text) to authenticated;
