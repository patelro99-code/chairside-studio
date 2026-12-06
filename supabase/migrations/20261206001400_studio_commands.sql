-- Sprint 6 · Single-command studio, aesthetics, weekly autopilot, public pilot requests.

-- Every studio command and the plan the orchestrator derived from it.
create table public.studio_commands (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  origin text not null default 'user' check (origin in ('user', 'chip', 'autopilot_weekly')),
  prompt text not null check (char_length(prompt) between 3 and 1000),
  plan jsonb not null default '{}',
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  error text,
  attached_asset_ids uuid[] not null default '{}',
  item_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index studio_commands_practice on public.studio_commands (practice_id, created_at desc);

alter table public.content_items
  add column aesthetic text check (aesthetic in ('modern_editorial', 'vibrant_clinic', 'warm_family', 'luxury_minimalist')),
  add column command_id uuid references public.studio_commands (id) on delete set null,
  add column planned_for timestamptz;
alter table public.content_items drop constraint if exists content_items_origin_check;
alter table public.content_items add constraint content_items_origin_check check (origin in ('manual', 'autopilot', 'command'));
create index content_items_command on public.content_items (command_id);

-- Weekly goodwill pack (in addition to the per-photo autopilot).
alter table public.practices
  add column autopilot_weekly boolean not null default false,
  add column autopilot_last_weekly_at timestamptz;

-- Folder chosen by auto-detection vs picked by hand (shown in settings).
alter table public.practice_watch_folders add column auto_detected boolean not null default false;
grant select (auto_detected) on public.practice_watch_folders to authenticated;

create trigger studio_commands_audit after insert or update or delete on public.studio_commands
  for each row execute function audit.capture();

alter table public.studio_commands enable row level security;
revoke all on public.studio_commands from anon, authenticated;
grant select on public.studio_commands to authenticated;
create policy "commands: members read" on public.studio_commands for select to authenticated using (private.is_member(practice_id));

-- ---------------------------------------------------------------------------
-- Public "request a pilot invitation" form (homepage). No pricing involved.
-- ---------------------------------------------------------------------------
create table public.pilot_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  practice_name text not null check (char_length(practice_name) between 2 and 160),
  email text not null check (char_length(email) between 5 and 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text check (char_length(role) <= 60),
  message text check (char_length(message) <= 1000),
  status text not null default 'new' check (status in ('new', 'contacted', 'invited', 'declined')),
  created_at timestamptz not null default now()
);
create index pilot_requests_email on public.pilot_requests (lower(email), created_at desc);
alter table public.pilot_requests enable row level security;
revoke all on public.pilot_requests from anon, authenticated;

create or replace function public.request_pilot_invite(p_name text, p_practice text, p_email text, p_role text, p_message text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if char_length(trim(coalesce(p_name, ''))) < 2 or char_length(trim(coalesce(p_practice, ''))) < 2
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    return false;
  end if;
  -- One request per email per day; repeats report success so nothing is revealed.
  if exists (select 1 from public.pilot_requests where lower(email) = v_email and created_at > now() - interval '1 day') then
    return true;
  end if;
  -- Crude global brake against floods: at most 200 requests per hour.
  if (select count(*) from public.pilot_requests where created_at > now() - interval '1 hour') >= 200 then
    return true;
  end if;
  insert into public.pilot_requests (name, practice_name, email, role, message)
  values (left(trim(p_name), 120), left(trim(p_practice), 160), v_email, nullif(left(trim(coalesce(p_role, '')), 60), ''), nullif(left(trim(coalesce(p_message, '')), 1000), ''));
  return true;
end;
$$;
revoke all on function public.request_pilot_invite(text, text, text, text, text) from public;
grant execute on function public.request_pilot_invite(text, text, text, text, text) to anon, authenticated, service_role;
