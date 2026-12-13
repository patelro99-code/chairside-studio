-- Sprint 8 · post-Phase 5: theme override audit + campaign-level overrides, and automation heartbeats.
--
--   * content_items.theme_override_by/_at, campaign_kits.theme_override/_by/_at: who changed a design's
--     (or campaign's) colours and when. Stamped by trigger; overrides are validated (known keys, hex
--     colours, short font names). Overrides live on the design/campaign only and never touch the
--     practice's Brand Kit (practice_brand_profiles is not written by any of this).
--   * ops_heartbeats: last success/error per background automation, so Master Console can show what's
--     really running. Service role only.
-- Idempotent.

-- ---------------------------------------------------------------- override validation
create or replace function private.valid_theme_override(o jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select o is null or (
    jsonb_typeof(o) = 'object'
    and not exists (
      select 1 from jsonb_each(o) e
      where e.key not in ('color_primary', 'color_secondary', 'color_accent', 'color_surface', 'color_text', 'heading_font', 'body_font')
         or jsonb_typeof(e.value) not in ('string', 'null')
         or (e.key like 'color\_%' and e.value <> 'null'::jsonb and (e.value #>> '{}') !~ '^#[0-9A-Fa-f]{6}$')
         or (e.key like '%\_font' and e.value <> 'null'::jsonb and char_length(e.value #>> '{}') > 60)
    )
  );
$$;

-- ---------------------------------------------------------------- designs
alter table public.content_items
  add column if not exists theme_override_by uuid references auth.users (id) on delete set null,
  add column if not exists theme_override_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'content_items_theme_override_valid') then
    alter table public.content_items add constraint content_items_theme_override_valid check (private.valid_theme_override(theme_override)) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- campaigns
alter table public.campaign_kits
  add column if not exists theme_override jsonb,
  add column if not exists theme_override_by uuid references auth.users (id) on delete set null,
  add column if not exists theme_override_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'campaign_kits_theme_override_valid') then
    alter table public.campaign_kits add constraint campaign_kits_theme_override_valid check (private.valid_theme_override(theme_override));
  end if;
end $$;

-- Stamp who/when whenever the override changes. A signed-in user is recorded as themselves; server
-- code (service role) must name the actor in theme_override_by, otherwise it's left empty.
create or replace function private.stamp_theme_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_changed boolean;
begin
  if tg_table_name = 'content_items' then
    v_changed := tg_op = 'INSERT' and (new.theme_override is not null or new.override_theme)
      or tg_op = 'UPDATE' and (new.theme_override is distinct from old.theme_override or new.override_theme is distinct from old.override_theme);
  else
    v_changed := tg_op = 'INSERT' and new.theme_override is not null
      or tg_op = 'UPDATE' and new.theme_override is distinct from old.theme_override;
  end if;
  if v_changed then
    new.theme_override_at := now();
    new.theme_override_by := coalesce(
      auth.uid(),
      case when tg_op = 'INSERT' or new.theme_override_by is distinct from old.theme_override_by then new.theme_override_by end
    );
  elsif tg_op = 'UPDATE' then
    -- The stamp only moves with the override itself.
    new.theme_override_at := old.theme_override_at;
    new.theme_override_by := old.theme_override_by;
  end if;
  return new;
end $$;

drop trigger if exists content_items_theme_stamp on public.content_items;
create trigger content_items_theme_stamp before insert or update on public.content_items
  for each row execute function private.stamp_theme_override();
drop trigger if exists campaign_kits_theme_stamp on public.campaign_kits;
create trigger campaign_kits_theme_stamp before insert or update on public.campaign_kits
  for each row execute function private.stamp_theme_override();

-- ---------------------------------------------------------------- automation heartbeats
create table if not exists public.ops_heartbeats (
  name text primary key check (name ~ '^[a-z0-9_]{2,40}$'),
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  last_detail jsonb,
  updated_at timestamptz not null default now()
);
alter table public.ops_heartbeats enable row level security;
revoke all on public.ops_heartbeats from anon, authenticated;
