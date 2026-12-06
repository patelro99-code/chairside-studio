-- Sprint 5 · Social scheduling, engagement metrics, Stripe webhooks, paywall flags.

create table public.practice_social (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  provider text not null default 'sandbox' check (provider in ('ayrshare', 'sandbox')),
  profile_key_ciphertext text,
  platforms text[] not null default '{}',
  linked_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  content_item_id uuid not null references public.content_items (id) on delete cascade,
  platforms text[] not null check (
    cardinality(platforms) between 1 and 6
    and platforms <@ array['instagram', 'facebook', 'linkedin', 'tiktok', 'gbp', 'x']
  ),
  caption text not null check (char_length(caption) <= 2200),
  media_paths text[] not null default '{}',
  scheduled_for timestamptz not null,
  status text not null default 'queued' check (status in ('queued', 'publishing', 'published', 'failed', 'cancelled')),
  provider text not null check (provider in ('ayrshare', 'sandbox')),
  provider_post_id text,
  post_urls jsonb not null default '{}',
  error text,
  attempts int not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index scheduled_posts_due on public.scheduled_posts (scheduled_for) where status = 'queued';
create index scheduled_posts_practice on public.scheduled_posts (practice_id, scheduled_for desc);

-- Only approved content can be scheduled (defence in depth behind the server action).
create or replace function private.require_approved_content()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.content_items c
     where c.id = new.content_item_id and c.practice_id = new.practice_id and c.status = 'approved'
  ) then
    raise exception 'only approved content can be scheduled' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger scheduled_posts_approved before insert on public.scheduled_posts
  for each row execute function private.require_approved_content();

create table public.post_metrics (
  id bigint generated always as identity primary key,
  scheduled_post_id uuid not null references public.scheduled_posts (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,
  platform text not null,
  captured_at timestamptz not null default now(),
  impressions int,
  reach int,
  likes int,
  comments int,
  shares int,
  saves int,
  clicks int,
  video_views int
);
create index post_metrics_practice on public.post_metrics (practice_id, captured_at desc);

create trigger practice_social_updated before update on public.practice_social
  for each row execute function private.set_updated_at();
create trigger scheduled_posts_audit after insert or update or delete on public.scheduled_posts
  for each row execute function audit.capture();
create trigger practice_social_audit after insert or update or delete on public.practice_social
  for each row execute function audit.capture();

alter table public.practice_social enable row level security;
alter table public.scheduled_posts enable row level security;
alter table public.post_metrics enable row level security;
revoke all on public.practice_social, public.scheduled_posts, public.post_metrics from anon, authenticated;

grant select (practice_id, provider, platforms, linked_at) on public.practice_social to authenticated;
create policy "social: members read" on public.practice_social for select to authenticated using (private.is_member(practice_id));
grant select on public.scheduled_posts, public.post_metrics to authenticated;
create policy "posts: members read" on public.scheduled_posts for select to authenticated using (private.is_member(practice_id));
create policy "metrics: members read" on public.post_metrics for select to authenticated using (private.is_member(practice_id));

-- Stripe webhook idempotency (service role only).
create table billing.stripe_events (
  id text primary key,
  type text not null,
  practice_id uuid references public.practices (id) on delete set null,
  received_at timestamptz not null default now()
);
alter table billing.stripe_events enable row level security;
revoke all on billing.stripe_events from public, anon, authenticated;
grant select, insert on billing.stripe_events to service_role;
create policy "stripe events: service role only" on billing.stripe_events for all to service_role using (true) with check (true);

-- Practices learn only what the UI needs: whether billing exists for them, and access mode.
create or replace function public.workspace_flags(p_practice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state billing.state;
begin
  if not (private.is_member(p_practice_id) or private.is_platform_admin()) then
    raise exception 'not a member of this practice' using errcode = 'insufficient_privilege';
  end if;
  select state into v_state from billing.practice_billing where practice_id = p_practice_id;
  return jsonb_build_object(
    'show_billing', v_state in ('conversion_required', 'paid_active', 'past_due'),
    'access', case
      when v_state = 'conversion_required' then 'paywall'
      when v_state = 'cancelled' then 'read_only'
      else 'full' end,
    'billing_state', case when v_state in ('conversion_required', 'paid_active', 'past_due') then v_state::text end
  );
end;
$$;
