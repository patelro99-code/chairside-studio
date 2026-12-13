-- Consent hardening (Gemini's pilot gates on the consent ledger).
--
--   1. Durable provider cancel: a post already handed to Ayrshare is not "cancelled" until Ayrshare confirms.
--      Withdrawal/expiry moves it to cancel_pending; the poll retries the cancel and only then marks it
--      cancelled. Stalled cancels show in Master Console (and on the takedown list).
--   3. A blocked campaign blocks its case's scheduling, but archived/failed campaigns no longer do, so
--      archiving a dead blocked campaign after re-consent frees the case.
-- (2, no-store + preview blocking, is app-side. 4 is a concurrency test.) Idempotent.

alter table public.scheduled_posts drop constraint if exists scheduled_posts_status_check;
alter table public.scheduled_posts add constraint scheduled_posts_status_check
  check (status in ('queued', 'publishing', 'published', 'failed', 'cancelled', 'cancel_pending'));
alter table public.scheduled_posts
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists cancel_attempts int not null default 0;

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
  -- Posts only in Chairside are cancelled outright; posts already at a provider wait for its confirmation.
  with c as (
    update public.scheduled_posts sp
       set status = case when sp.provider <> 'sandbox' and sp.provider_post_id is not null then 'cancel_pending' else 'cancelled' end,
           cancel_requested_at = now(),
           error = left(p_reason, 200)
     where sp.status = 'queued'
       and sp.content_item_id in (select i.id from public.content_items i where i.case_id = p_case_id)
    returning sp.id, sp.practice_id, sp.provider, sp.provider_post_id, sp.status
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'practice_id', practice_id, 'provider', provider, 'provider_post_id', provider_post_id, 'status', status)), '[]'::jsonb)
    into v_cancelled from c;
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
    -- Serialise with withdrawal (which holds the case row FOR UPDATE): wait for it, then re-read.
    perform 1 from public.clinical_cases where id = i.case_id for share;
    if exists (
      select 1 from public.campaign_kits k
       where (k.id = i.kit_id or k.case_id = i.case_id)
         and k.consent_blocked_at is not null
         and k.status not in ('failed', 'archived')
    ) then
      raise exception 'consent: This campaign is blocked because consent was withdrawn or expired' using errcode = 'check_violation';
    end if;
    v_reason := private.consent_allows(i.case_id, private.channel_for_format(i.format));
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'check_violation';
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'published' and old.status is distinct from 'published' then
    -- The provider may already have posted; record it and flag it rather than lose the trail.
    if private.consent_allows(i.case_id, private.channel_for_format(i.format)) is not null
       or old.status = 'cancel_pending' then
      new.consent_flag := 'published_after_revoke';
    end if;
  end if;
  return new;
end $$;
