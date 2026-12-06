-- Sprint 1 · Migration 5/7
-- Silent Month-1 pilot -> £100/month Stripe subscription state machine.
--
-- Nothing in this schema is readable by practices. The only thing practice
-- users can learn is a single boolean from public.workspace_flags(): whether
-- billing UI may be shown. It is false in the pilot, so no pricing, billing
-- tabs or countdowns can render during Month 1.
--
-- States:
--   pilot_active         free pilot, no billing UI (default)
--   conversion_required  you pressed the paywall trigger (from day 30): upgrade
--                        screen + value summary + Stripe Checkout are shown
--   paid_active          practice opted in at Checkout (Stripe webhook)
--   past_due             payment failed, Stripe retrying
--   cancelled            ended; data returned then deleted per DPA

create type billing.state as enum (
  'pilot_active',
  'conversion_required',
  'paid_active',
  'past_due',
  'cancelled'
);

create table billing.practice_billing (
  practice_id              uuid primary key references public.practices (id) on delete cascade,
  state                    billing.state not null default 'pilot_active',
  state_changed_at         timestamptz not null default now(),
  pilot_started_at         timestamptz not null default now(),
  eligible_at              timestamptz not null default (now() + interval '30 days'),
  conversion_triggered_at  timestamptz,
  conversion_triggered_by  uuid references auth.users (id) on delete set null,
  currency                 text not null default 'GBP' check (currency in ('GBP', 'EUR', 'BRL', 'USD', 'AUD')),
  vault_addon              boolean not null default false,
  stripe_customer_id       text unique,
  stripe_subscription_id   text unique,
  stripe_price_id          text,
  current_period_end       timestamptz,
  notes                    text,
  updated_at               timestamptz not null default now()
);

create index practice_billing_state_idx on billing.practice_billing (state, eligible_at);

create trigger practice_billing_updated_at before update on billing.practice_billing
  for each row execute function private.set_updated_at();

create trigger practice_billing_audit after insert or update or delete on billing.practice_billing
  for each row execute function audit.capture();

-- Allowed transitions and who may make them.
create table billing.allowed_transitions (
  from_state  billing.state not null,
  to_state    billing.state not null,
  actor       text not null check (actor in ('founder', 'stripe_webhook', 'practice')),
  primary key (from_state, to_state, actor)
);

insert into billing.allowed_transitions (from_state, to_state, actor) values
  ('pilot_active',        'conversion_required', 'founder'),
  ('pilot_active',        'cancelled',           'founder'),
  ('conversion_required', 'pilot_active',        'founder'),          -- extend the pilot
  ('conversion_required', 'paid_active',         'stripe_webhook'),   -- practice completed Checkout
  ('conversion_required', 'cancelled',           'founder'),
  ('conversion_required', 'cancelled',           'practice'),         -- practice declines
  ('paid_active',         'past_due',            'stripe_webhook'),
  ('paid_active',         'cancelled',           'stripe_webhook'),
  ('paid_active',         'cancelled',           'founder'),
  ('past_due',            'paid_active',         'stripe_webhook'),
  ('past_due',            'cancelled',           'stripe_webhook'),
  ('past_due',            'cancelled',           'founder');

-- Append-only history of every move.
create table billing.events (
  id            bigint generated always as identity primary key,
  practice_id   uuid not null references public.practices (id) on delete cascade,
  from_state    billing.state not null,
  to_state      billing.state not null,
  actor         text not null,
  actor_user    uuid,
  note          text,
  occurred_at   timestamptz not null default now()
);

create index billing_events_practice_idx on billing.events (practice_id, occurred_at desc);

create or replace function billing.block_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.practices p where p.id = old.practice_id) then
    return old;  -- allow cascade when a practice is deleted
  end if;
  raise exception 'billing.events is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger billing_events_append_only
  before update or delete on billing.events
  for each row execute function billing.block_event_mutation();

-- Every new practice starts in the silent pilot.
create or replace function private.start_pilot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into billing.practice_billing (practice_id, currency)
  values (new.id, new.currency)
  on conflict (practice_id) do nothing;
  return new;
end;
$$;

create trigger practices_start_pilot
  after insert on public.practices
  for each row execute function private.start_pilot();

revoke execute on function private.start_pilot() from public, anon, authenticated;

-- The only way state changes.
create or replace function billing.transition(
  p_practice_id  uuid,
  p_to           billing.state,
  p_actor        text,
  p_actor_user   uuid default null,
  p_note         text default null,
  p_force        boolean default false,
  p_extend_days  integer default null
)
returns billing.practice_billing
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row  billing.practice_billing;
  v_from billing.state;
begin
  select * into v_row from billing.practice_billing
  where practice_id = p_practice_id
  for update;

  if not found then
    raise exception 'no billing record for practice %', p_practice_id using errcode = 'no_data_found';
  end if;

  v_from := v_row.state;

  if not exists (
    select 1 from billing.allowed_transitions t
    where t.from_state = v_row.state and t.to_state = p_to and t.actor = p_actor
  ) then
    raise exception 'transition % -> % is not allowed for actor %', v_row.state, p_to, p_actor
      using errcode = 'check_violation';
  end if;

  -- The paywall can only be triggered from day 30, unless you explicitly force it.
  if v_row.state = 'pilot_active' and p_to = 'conversion_required'
     and now() < v_row.eligible_at and not p_force then
    raise exception 'practice is not eligible until % (pass p_force to override)', v_row.eligible_at
      using errcode = 'check_violation';
  end if;

  -- Extending the pilot needs a number of days and resets eligibility.
  if v_row.state = 'conversion_required' and p_to = 'pilot_active' then
    if p_extend_days is null or p_extend_days not between 1 and 90 then
      raise exception 'extending the pilot needs p_extend_days between 1 and 90'
        using errcode = 'check_violation';
    end if;
  end if;

  update billing.practice_billing b set
    state = p_to,
    state_changed_at = now(),
    eligible_at = case
      when p_to = 'pilot_active' then now() + make_interval(days => p_extend_days)
      else b.eligible_at end,
    conversion_triggered_at = case
      when p_to = 'conversion_required' then now()
      else b.conversion_triggered_at end,
    conversion_triggered_by = case
      when p_to = 'conversion_required' then p_actor_user
      else b.conversion_triggered_by end
  where b.practice_id = p_practice_id
  returning * into v_row;

  insert into billing.events (practice_id, from_state, to_state, actor, actor_user, note)
  values (p_practice_id, v_from, p_to, p_actor, p_actor_user, p_note);

  return v_row;
end;
$$;

-- Founder dashboard view: pilot age and eligibility, computed live.
create or replace view billing.founder_overview
with (security_invoker = true)
as
select
  p.id                    as practice_id,
  p.name                  as practice_name,
  p.region,
  b.state,
  b.pilot_started_at,
  b.eligible_at,
  (now() >= b.eligible_at) as is_eligible,
  floor(extract(epoch from (now() - b.pilot_started_at)) / 86400)::int as days_since_start,
  b.conversion_triggered_at,
  b.currency,
  b.stripe_subscription_id
from public.practices p
join billing.practice_billing b on b.practice_id = p.id;

-- The ONLY billing fact practice users can read: may billing UI render?
create or replace function public.workspace_flags(p_practice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_member(p_practice_id) or private.is_platform_admin()) then
    raise exception 'not a member of this practice' using errcode = 'insufficient_privilege';
  end if;

  return jsonb_build_object(
    'show_billing', exists (
      select 1 from billing.practice_billing b
      where b.practice_id = p_practice_id
        and b.state in ('conversion_required', 'paid_active', 'past_due')
    )
  );
end;
$$;

-- Privileges
alter table billing.practice_billing   enable row level security;
alter table billing.allowed_transitions enable row level security;
alter table billing.events             enable row level security;

revoke all on all tables in schema billing from public, anon, authenticated;
grant select on billing.practice_billing, billing.allowed_transitions, billing.events, billing.founder_overview to service_role;
grant update (stripe_customer_id, stripe_subscription_id, stripe_price_id, current_period_end, notes, vault_addon)
  on billing.practice_billing to service_role;

-- service_role bypasses RLS; these policies document intent for any future role.
create policy "billing: service role only" on billing.practice_billing for all to service_role using (true) with check (true);
create policy "billing events: service role only" on billing.events for all to service_role using (true) with check (true);
create policy "transitions: service role only" on billing.allowed_transitions for select to service_role using (true);

revoke execute on all functions in schema billing from public, anon, authenticated;
grant execute on function billing.transition(uuid, billing.state, text, uuid, text, boolean, integer) to service_role;

revoke execute on function public.workspace_flags(uuid) from public, anon;
grant execute on function public.workspace_flags(uuid) to authenticated, service_role;
