-- Subscription, one-month trial, founder-only pilot and a monthly AI cost ceiling.
-- Prices, allowances and costs are settings in billing.settings, changed only by Arc's owner.
-- Existing practices keep the state they have. No data is deleted.

create table if not exists billing.settings (
  id boolean primary key default true check (id),
  price_pence int not null default 10000 check (price_pence between 0 and 1000000),
  price_currency text not null default 'GBP' check (price_currency in ('GBP', 'EUR', 'BRL', 'USD', 'AUD')),
  trial_months int not null default 1 check (trial_months between 0 and 12),
  pilot_days int not null default 28 check (pilot_days between 1 and 180),
  -- Off until Arc's owner turns it on. Pilot practices never see prices either way.
  show_prices boolean not null default false,
  -- 'live' is deliberately not an allowed value: real charges need a future migration.
  stripe_mode text not null default 'test' check (stripe_mode in ('test')),
  allowances jsonb not null default '{
    "trial":      {"image_edit": 10,  "image_gen": 10, "video_gen": 4,  "voiceover": 4},
    "pilot":      {"image_edit": 40,  "image_gen": 40, "video_gen": 16, "voiceover": 16},
    "studio":     {"image_edit": 40,  "image_gen": 40, "video_gen": 16, "voiceover": 16},
    "studio_pro": {"image_edit": 100, "image_gen": 60, "video_gen": 40, "voiceover": 40}}',
  ai_ceiling_pence jsonb not null default '{"trial": 600, "pilot": 1500, "studio": 1500, "studio_pro": 4500}',
  -- Estimated cost in pence of one unit (video: one second). Only the video figures come from published prices.
  unit_costs jsonb not null default '{"text": 2, "vision": 1, "image_edit": 4, "image_gen": 5, "voiceover": 5, "video_text_second": 9.3, "video_photo_second": 3.9}',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into billing.settings (id) values (true) on conflict do nothing;
alter table billing.settings enable row level security;
revoke all on billing.settings from public, anon, authenticated, service_role;
grant select on billing.settings to service_role;
drop policy if exists "billing settings: service role reads" on billing.settings;
create policy "billing settings: service role reads" on billing.settings for select to service_role using (true);
drop trigger if exists billing_settings_audit on billing.settings;
create trigger billing_settings_audit after update on billing.settings for each row execute function audit.capture();

alter table billing.practice_billing
  add column if not exists trial_ends_at timestamptz,
  add column if not exists pilot_ends_at timestamptz,
  add column if not exists ai_ceiling_pence int check (ai_ceiling_pence between 0 and 1000000);

-- ---------------------------------------------------------------- states
alter table billing.allowed_transitions drop constraint if exists allowed_transitions_actor_check;
alter table billing.allowed_transitions add constraint allowed_transitions_actor_check check (actor in ('founder', 'stripe_webhook', 'practice', 'system'));
insert into billing.allowed_transitions (from_state, to_state, actor) values
  ('trial_active', 'conversion_required', 'founder'),
  ('trial_active', 'conversion_required', 'system'),
  ('trial_active', 'paid_active', 'stripe_webhook'),
  ('trial_active', 'pilot_active', 'founder'),
  ('trial_active', 'cancelled', 'founder'),
  ('trial_active', 'cancelled', 'practice'),
  ('pilot_active', 'conversion_required', 'system')
on conflict do nothing;

/** The state right now: a trial or pilot whose time is up counts as ended even before the daily job records it. */
create or replace function billing.effective_state(b billing.practice_billing)
returns billing.state language sql stable set search_path = '' as $$
  select case
    when b.state = 'trial_active' and now() >= coalesce(b.trial_ends_at, 'infinity') then 'conversion_required'::billing.state
    when b.state = 'pilot_active' and now() >= coalesce(b.pilot_ends_at, 'infinity') then 'conversion_required'::billing.state
    else b.state end
$$;

create or replace function billing.expire_due()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select b.practice_id, b.state from billing.practice_billing b where billing.effective_state(b) is distinct from b.state for update loop
    update billing.practice_billing set state = 'conversion_required', state_changed_at = now(), conversion_triggered_at = now() where practice_id = r.practice_id;
    insert into billing.events (practice_id, from_state, to_state, actor, note)
    values (r.practice_id, r.state, 'conversion_required', 'system', case r.state when 'trial_active' then 'Free month ended' else 'Pilot ended' end);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function private.start_pilot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into billing.practice_billing (practice_id, currency, state, trial_ends_at)
  values (new.id, new.currency, 'trial_active', now() + make_interval(months => (select trial_months from billing.settings)))
  on conflict (practice_id) do nothing;
  return new;
end $$;

-- Same rules as before, plus: moving to a pilot always needs an end date.
create or replace function billing.transition(
  p_practice_id uuid, p_to billing.state, p_actor text, p_actor_user uuid default null, p_note text default null, p_force boolean default false, p_extend_days integer default null
) returns billing.practice_billing language plpgsql security definer set search_path = '' as $$
declare v_row billing.practice_billing; v_from billing.state;
begin
  perform billing.expire_due();
  select * into v_row from billing.practice_billing where practice_id = p_practice_id for update;
  if not found then raise exception 'no billing record for practice %', p_practice_id using errcode = 'no_data_found'; end if;
  v_from := v_row.state;
  if not exists (select 1 from billing.allowed_transitions t where t.from_state = v_from and t.to_state = p_to and t.actor = p_actor) then
    raise exception 'transition % -> % is not allowed for actor %', v_from, p_to, p_actor using errcode = 'check_violation';
  end if;
  if v_from in ('pilot_active', 'trial_active') and p_to = 'conversion_required' and now() < coalesce(case v_from when 'trial_active' then v_row.trial_ends_at else v_row.pilot_ends_at end, v_row.eligible_at) and not p_force then
    raise exception 'practice is not eligible until % (pass p_force to override)', coalesce(case v_from when 'trial_active' then v_row.trial_ends_at else v_row.pilot_ends_at end, v_row.eligible_at) using errcode = 'check_violation';
  end if;
  if p_to = 'pilot_active' and (p_extend_days is null or p_extend_days not between 1 and 180) then
    raise exception 'extending the pilot needs p_extend_days between 1 and 180' using errcode = 'check_violation';
  end if;
  update billing.practice_billing b set
    state = p_to, state_changed_at = now(),
    eligible_at = case when p_to = 'pilot_active' then now() + make_interval(days => p_extend_days) else b.eligible_at end,
    pilot_ends_at = case when p_to = 'pilot_active' then now() + make_interval(days => p_extend_days) else b.pilot_ends_at end,
    conversion_triggered_at = case when p_to = 'conversion_required' then now() else b.conversion_triggered_at end,
    conversion_triggered_by = case when p_to = 'conversion_required' then p_actor_user else b.conversion_triggered_by end
  where b.practice_id = p_practice_id returning * into v_row;
  insert into billing.events (practice_id, from_state, to_state, actor, actor_user, note) values (p_practice_id, v_from, p_to, p_actor, p_actor_user, p_note);
  return v_row;
end $$;

-- ---------------------------------------------------------------- what a practice may do and see
create or replace function billing.access_for(p_practice_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case billing.effective_state(b) when 'conversion_required' then 'paywall' when 'cancelled' then 'read_only' else 'full' end
    from billing.practice_billing b where b.practice_id = p_practice_id
$$;

create or replace function billing.tier_for(b billing.practice_billing)
returns text language sql stable set search_path = '' as $$
  select case when b.plan = 'studio_pro' then 'studio_pro' when b.state = 'trial_active' then 'trial' when b.state = 'pilot_active' then 'pilot' else 'studio' end
$$;

create or replace function public.workspace_flags(p_practice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b billing.practice_billing; s billing.settings; v_state billing.state; v_prices boolean;
begin
  if not (private.is_member(p_practice_id) or private.is_platform_admin()) then
    raise exception 'not a member of this practice' using errcode = 'insufficient_privilege';
  end if;
  select * into b from billing.practice_billing where practice_id = p_practice_id;
  select * into s from billing.settings;
  v_state := billing.effective_state(b);
  -- A pilot never shows prices, and nobody sees one until Arc's owner turns prices on.
  v_prices := s.show_prices and v_state <> 'pilot_active' and not (b.pilot_ends_at is not null and now() < b.pilot_ends_at);
  return jsonb_build_object(
    'show_billing', v_state in ('conversion_required', 'paid_active', 'past_due'),
    'access', billing.access_for(p_practice_id),
    'billing_state', case when v_state <> 'pilot_active' then v_state::text end,
    'pro', coalesce(b.plan = 'studio_pro', false),
    'trial_ends_at', case when v_state = 'trial_active' then b.trial_ends_at end,
    'price', case when v_prices then jsonb_build_object('pence', s.price_pence, 'currency', s.price_currency) end);
end $$;

-- Server-side copy of the same answer for background jobs. Service role only.
create or replace function public.practice_access(p_practice_id uuid)
returns text language sql stable security definer set search_path = '' as $$ select billing.access_for(p_practice_id) $$;

-- No posting from an account that isn't in trial, pilot or paid.
create or replace function private.scheduled_post_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if billing.access_for(new.practice_id) is distinct from 'full' then
    raise exception 'billing: This practice''s access has ended' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists scheduled_posts_account on public.scheduled_posts;
create trigger scheduled_posts_account before insert on public.scheduled_posts for each row execute function private.scheduled_post_account();

-- ---------------------------------------------------------------- AI spend
alter table public.ai_usage add column if not exists est_cost_pence numeric(10, 2) not null default 0 check (est_cost_pence >= 0);
alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check check (kind in ('image_edit', 'image_gen', 'video_gen', 'voiceover', 'text', 'vision'));
alter table public.ai_usage drop constraint if exists ai_usage_provider_check;
alter table public.ai_usage add constraint ai_usage_provider_check check (provider in ('ai_gateway', 'runway', 'elevenlabs', 'bedrock', 'rekognition'));

create or replace function private.london_month_start()
returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'Europe/London') at time zone 'Europe/London'
$$;

create or replace function public.ai_allowance(p_practice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b billing.practice_billing; s billing.settings; t text; v_used jsonb; v_cost numeric;
begin
  select * into b from billing.practice_billing where practice_id = p_practice_id;
  select * into s from billing.settings;
  t := billing.tier_for(b);
  select coalesce(jsonb_object_agg(kind, u), '{}'), coalesce(sum(c), 0) into v_used, v_cost from (
    select kind, sum(units) u, sum(est_cost_pence) c from public.ai_usage where practice_id = p_practice_id and created_at >= private.london_month_start() group by kind) x;
  return jsonb_build_object('tier', t, 'limits', s.allowances -> t, 'used', v_used, 'spent_pence', v_cost,
    'ceiling_pence', coalesce(b.ai_ceiling_pence, (s.ai_ceiling_pence ->> t)::int));
end $$;

/**
 * Call before any paid AI request. Under a per-practice lock it checks access, the allowance and the
 * ceiling, then books the estimated cost, so two requests at once can't both slip under the limit.
 */
create or replace function public.reserve_ai_spend(p_practice_id uuid, p_kind text, p_provider text, p_cost_key text, p_quantity numeric, p_actor uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a jsonb; v_cost numeric; v_id uuid; v_limit int;
begin
  perform pg_advisory_xact_lock(hashtextextended('ai_spend:' || p_practice_id::text, 0));
  if billing.access_for(p_practice_id) is distinct from 'full' then raise exception 'billing: This practice''s access has ended' using errcode = 'P0001'; end if;
  a := public.ai_allowance(p_practice_id);
  select (unit_costs ->> p_cost_key)::numeric * p_quantity into v_cost from billing.settings;
  if v_cost is null or p_quantity <= 0 then raise exception 'No cost is set for %', p_cost_key using errcode = 'P0001'; end if;
  if p_kind not in ('text', 'vision') then
    v_limit := coalesce((a -> 'limits' ->> p_kind)::int, 0);
    if coalesce((a -> 'used' ->> p_kind)::int, 0) >= v_limit then
      raise exception 'allowance: You''ve used this month''s % %s. It resets on the 1st.', v_limit, replace(p_kind, '_', ' ') using errcode = 'P0001';
    end if;
  end if;
  if (a ->> 'spent_pence')::numeric + v_cost > (a ->> 'ceiling_pence')::numeric then
    raise exception 'ceiling: This month''s AI limit has been reached. It resets on the 1st.' using errcode = 'P0001';
  end if;
  insert into public.ai_usage (practice_id, kind, provider, units, actor, est_cost_pence) values (p_practice_id, p_kind, p_provider, 1, p_actor, v_cost) returning id into v_id;
  return v_id;
end $$;

/** The request failed, so nothing was used. */
create or replace function public.release_ai_spend(p_id uuid)
returns void language sql security definer set search_path = '' as $$ delete from public.ai_usage where id = p_id and created_at > now() - interval '1 day' $$;

-- ---------------------------------------------------------------- Arc's owner only
create or replace function public.admin_start_pilot(p_practice_id uuid, p_starts_on date, p_days int default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare b billing.practice_billing; v_days int; v_ends timestamptz;
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can start a pilot' using errcode = 'insufficient_privilege'; end if;
  perform billing.expire_due();
  select * into b from billing.practice_billing where practice_id = p_practice_id for update;
  if b.practice_id is null then raise exception 'Practice not found'; end if;
  if b.state in ('paid_active', 'past_due', 'cancelled') then raise exception 'A % practice can''t be moved to a pilot', replace(b.state::text, '_', ' ') using errcode = 'check_violation'; end if;
  v_days := coalesce(p_days, (select pilot_days from billing.settings));
  if v_days not between 1 and 180 then raise exception 'Pilot length must be 1 to 180 days' using errcode = 'check_violation'; end if;
  -- Free from now, and for the full length counted from the start date (London time).
  v_ends := greatest(p_starts_on, (now() at time zone 'Europe/London')::date)::timestamp at time zone 'Europe/London';
  v_ends := ((v_ends at time zone 'Europe/London') + make_interval(days => v_days)) at time zone 'Europe/London';
  update billing.practice_billing set state = 'pilot_active', state_changed_at = now(), pilot_ends_at = v_ends, eligible_at = v_ends where practice_id = p_practice_id;
  update public.practices set region = 'uk' where id = p_practice_id and region <> 'uk';
  insert into billing.events (practice_id, from_state, to_state, actor, actor_user, note)
  values (p_practice_id, b.state, 'pilot_active', 'founder', auth.uid(), format('Pilot: free until %s', to_char(v_ends at time zone 'Europe/London', 'DD Mon YYYY')));
  return v_ends;
end $$;

create or replace function public.admin_set_billing_settings(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb;
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can change this' using errcode = 'insufficient_privilege'; end if;
  foreach k in array array['allowances', 'ai_ceiling_pence', 'unit_costs'] loop
    if p ? k then
      select s into v from (select to_jsonb(b) -> k s from billing.settings b) x;
      if (select array_agg(q order by q) from jsonb_object_keys(p -> k) q) is distinct from (select array_agg(q order by q) from jsonb_object_keys(v) q) then
        raise exception 'Keep every line in %', k using errcode = 'check_violation';
      end if;
    end if;
  end loop;
  if exists (select 1 from jsonb_each_text(coalesce(p -> 'ai_ceiling_pence', '{}') || coalesce(p -> 'unit_costs', '{}')) e where e.value !~ '^\d+(\.\d+)?$')
     or exists (select 1 from jsonb_each(coalesce(p -> 'allowances', '{}')) t, jsonb_each_text(t.value) e where e.value !~ '^\d+$') then
    raise exception 'Amounts must be zero or more' using errcode = 'check_violation';
  end if;
  update billing.settings set
    price_pence = coalesce((p ->> 'price_pence')::int, price_pence), trial_months = coalesce((p ->> 'trial_months')::int, trial_months),
    pilot_days = coalesce((p ->> 'pilot_days')::int, pilot_days), show_prices = coalesce((p ->> 'show_prices')::boolean, show_prices),
    allowances = coalesce(p -> 'allowances', allowances), ai_ceiling_pence = coalesce(p -> 'ai_ceiling_pence', ai_ceiling_pence),
    unit_costs = coalesce(p -> 'unit_costs', unit_costs), updated_by = auth.uid(), updated_at = now();
end $$;

create or replace function public.admin_set_ai_ceiling(p_practice_id uuid, p_pence int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'Only Arc''s owner can change this' using errcode = 'insufficient_privilege'; end if;
  update billing.practice_billing set ai_ceiling_pence = p_pence where practice_id = p_practice_id;
end $$;

grant select on billing.practice_billing to service_role;
revoke execute on all functions in schema billing from public, anon, authenticated;
grant execute on function billing.transition(uuid, billing.state, text, uuid, text, boolean, integer), billing.expire_due() to service_role;
do $$ declare f text; begin
  foreach f in array array['practice_access(uuid)', 'ai_allowance(uuid)', 'reserve_ai_spend(uuid, text, text, text, numeric, uuid)', 'release_ai_spend(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_start_pilot(uuid, date, int)', 'admin_set_billing_settings(jsonb)', 'admin_set_ai_ceiling(uuid, int)'] loop
    execute format('revoke all on function public.%s from public, anon, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
