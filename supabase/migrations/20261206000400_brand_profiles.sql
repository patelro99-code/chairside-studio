-- Sprint 1 · Migration 4/7
-- Practice Brand & Theme Synchronisation.
--
-- One brand profile per practice, created automatically with the practice.
-- Every generator (AI prompts, Remotion templates, print PDFs, QR codes)
-- reads these tokens first; a per-asset override is stored on the asset
-- itself (Sprint 4), never by editing this row.

create type public.brand_style_preset as enum (
  'clinical_minimalist',
  'warm_family',
  'luxury_aesthetic',
  'modern_bold',
  'custom'
);

create table public.practice_brand_profiles (
  practice_id  uuid primary key references public.practices (id) on delete cascade,

  -- Logos: object paths in the private `brand-assets` bucket ({practice_id}/...)
  logo_primary_path  text,
  logo_light_path    text,
  logo_dark_path     text,
  logo_icon_path     text,

  -- Colour palette (hex #RRGGBB)
  color_primary    text not null default '#0F4C5C' check (color_primary   ~ '^#[0-9A-Fa-f]{6}$'),
  color_secondary  text not null default '#5F8D96' check (color_secondary ~ '^#[0-9A-Fa-f]{6}$'),
  color_accent     text not null default '#E0A458' check (color_accent    ~ '^#[0-9A-Fa-f]{6}$'),
  color_surface    text not null default '#FFFFFF' check (color_surface   ~ '^#[0-9A-Fa-f]{6}$'),
  color_text       text not null default '#1B1B1B' check (color_text      ~ '^#[0-9A-Fa-f]{6}$'),

  -- Typography with web and print fallbacks
  heading_font                 text not null default 'Inter',
  heading_font_web_fallback    text not null default 'system-ui, -apple-system, "Segoe UI", sans-serif',
  heading_font_print_fallback  text not null default 'Helvetica, Arial, sans-serif',
  body_font                    text not null default 'Inter',
  body_font_web_fallback       text not null default 'system-ui, -apple-system, "Segoe UI", sans-serif',
  body_font_print_fallback     text not null default 'Helvetica, Arial, sans-serif',

  -- Visual style
  style_preset  public.brand_style_preset not null default 'clinical_minimalist',
  style_tokens  jsonb not null default '{"corner_radius": 8, "imagery": "clinical", "motion": "calm"}'::jsonb
                check (jsonb_typeof(style_tokens) = 'object'),

  -- Tone of voice
  tone_of_voice jsonb not null default '{
    "formality": "warm_professional",
    "reading_age": 12,
    "person": "we",
    "spelling": "en-GB",
    "do": ["explain the why", "invite questions", "use plain words"],
    "avoid": ["guarantees", "pressure to book", "superlatives"]
  }'::jsonb check (jsonb_typeof(tone_of_voice) = 'object'),
  sample_copy   text check (sample_copy is null or char_length(sample_copy) <= 5000),

  -- Where the brand lives today
  website_url     text check (website_url is null or website_url ~* '^https?://[^\s]+$'),
  social_handles  jsonb not null default '{}'::jsonb check (jsonb_typeof(social_handles) = 'object'),

  -- Theme-first rule: on unless the practice turns it off
  enforce_brand_theme_by_default boolean not null default true,

  -- Provenance (Sprint 2 extractor fills these)
  source             text not null default 'default' check (source in ('default', 'manual', 'extracted')),
  extracted_at       timestamptz,
  extraction_report  jsonb,
  approved_at        timestamptz,
  approved_by        uuid references auth.users (id) on delete set null,

  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Every new practice gets a default brand profile.
create or replace function private.create_default_brand_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.practice_brand_profiles (practice_id, tone_of_voice)
  values (
    new.id,
    jsonb_set(
      '{"formality": "warm_professional", "reading_age": 12, "person": "we",
        "do": ["explain the why", "invite questions", "use plain words"],
        "avoid": ["guarantees", "pressure to book", "superlatives"]}'::jsonb,
      '{spelling}', to_jsonb(new.locale)
    )
  )
  on conflict (practice_id) do nothing;
  return new;
end;
$$;

create trigger practices_create_brand_profile
  after insert on public.practices
  for each row execute function private.create_default_brand_profile();

-- Bump version on every real change.
create or replace function private.bump_brand_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if to_jsonb(new) - array['updated_at', 'version'] is distinct from to_jsonb(old) - array['updated_at', 'version'] then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger brand_profiles_version
  before update on public.practice_brand_profiles
  for each row execute function private.bump_brand_version();

create trigger brand_profiles_audit
  after insert or update or delete on public.practice_brand_profiles
  for each row execute function audit.capture();

revoke execute on function private.create_default_brand_profile() from public, anon, authenticated;
revoke execute on function private.bump_brand_version() from public, anon, authenticated;

-- RLS: everyone in the practice can read; owners and marketing staff can edit.
alter table public.practice_brand_profiles enable row level security;
revoke all on public.practice_brand_profiles from anon;

create policy "brand: members and super-admins read"
  on public.practice_brand_profiles for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

create policy "brand: owners, marketing and super-admins edit"
  on public.practice_brand_profiles for update to authenticated
  using (
    private.has_role(practice_id, array['owner', 'marketing']::public.practice_role[])
    or private.is_platform_admin()
  )
  with check (
    private.has_role(practice_id, array['owner', 'marketing']::public.practice_role[])
    or private.is_platform_admin()
  );
-- No INSERT/DELETE policies: rows are created by trigger and removed by cascade.
