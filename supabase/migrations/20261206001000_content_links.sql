-- Sprint 4 · Generated content, clinician register, short links + QR analytics.

-- Registrants named on content (UK: GDC number required on publicity).
create table public.practice_clinicians (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null check (char_length(display_name) between 2 and 80),
  registration_number text check (registration_number ~ '^[0-9]{4,8}$'),
  specialist_list text check (char_length(specialist_list) <= 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index practice_clinicians_practice on public.practice_clinicians (practice_id);

create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  format text not null check (format in ('social_post', 'carousel', 'story', 'reel', 'tv_video', 'leaflet', 'newsletter')),
  paper_size text check (paper_size in ('A4', 'A5', 'LETTER')),
  audience text not null default 'patients' check (audience in ('patients', 'referring_dentists')),
  topic text not null check (char_length(topic) between 3 and 200),
  region text not null default 'uk' check (region in ('uk', 'eu', 'br', 'us', 'au')),
  engine text not null check (engine in ('bedrock', 'extractive')),
  body jsonb not null,
  citations jsonb not null default '[]',
  compliance jsonb not null default '{}',
  compliance_passed boolean not null default false,
  override_theme boolean not null default false,
  theme_override jsonb,
  media_asset_ids uuid[] not null default '{}',
  clinician_ids uuid[] not null default '{}',
  short_link_id uuid,
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint approved_needs_pass check (status <> 'approved' or compliance_passed)
);
create index content_items_practice on public.content_items (practice_id, created_at desc);

create table public.short_links (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  slug text not null unique check (slug ~ '^[23456789a-km-np-z]{5,12}$'),
  destination text not null check (destination ~ '^https?://'),
  label text check (char_length(label) <= 120),
  content_item_id uuid references public.content_items (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create index short_links_practice on public.short_links (practice_id, created_at desc);
alter table public.content_items add constraint content_short_link_fk foreign key (short_link_id) references public.short_links (id) on delete set null;

-- Click/scan events. No IP addresses or full user agents are stored: only a
-- daily-rotating salted hash for unique counts, coarse device class and country.
create table public.link_events (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.short_links (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,
  occurred_at timestamptz not null default now(),
  channel text not null check (channel in ('qr', 'link')),
  device text not null check (device in ('mobile', 'tablet', 'desktop', 'bot', 'unknown')),
  referrer_host text check (char_length(referrer_host) <= 120),
  country text check (country ~ '^[A-Z]{2}$'),
  visitor_hash text check (char_length(visitor_hash) = 64)
);
create index link_events_link on public.link_events (link_id, occurred_at desc);
create index link_events_practice on public.link_events (practice_id, occurred_at desc);

create trigger content_items_updated before update on public.content_items
  for each row execute function private.set_updated_at();
create trigger content_items_audit after insert or update or delete on public.content_items
  for each row execute function audit.capture();
create trigger short_links_audit after insert or update or delete on public.short_links
  for each row execute function audit.capture();
create trigger practice_clinicians_audit after insert or update or delete on public.practice_clinicians
  for each row execute function audit.capture();

alter table public.practice_clinicians enable row level security;
alter table public.content_items enable row level security;
alter table public.short_links enable row level security;
alter table public.link_events enable row level security;
revoke all on public.practice_clinicians, public.content_items, public.short_links, public.link_events from anon, authenticated;

grant select on public.practice_clinicians, public.content_items, public.short_links, public.link_events to authenticated;
create policy "clinicians: members read" on public.practice_clinicians for select to authenticated using (private.is_member(practice_id));
create policy "content: members read" on public.content_items for select to authenticated using (private.is_member(practice_id));
create policy "links: members read" on public.short_links for select to authenticated using (private.is_member(practice_id));
create policy "link events: members read" on public.link_events for select to authenticated using (private.is_member(practice_id));

-- Owners manage the clinician register directly.
grant insert, update, delete on public.practice_clinicians to authenticated;
create policy "clinicians: owners write" on public.practice_clinicians for all to authenticated
  using (private.has_role(practice_id, array['owner']::public.practice_role[]))
  with check (private.has_role(practice_id, array['owner']::public.practice_role[]));

-- Public redirect: resolves a slug and records one event, callable with the
-- publishable key. Inputs are clamped; returns null for unknown/disabled links.
create or replace function public.resolve_short_link(
  p_slug text,
  p_channel text,
  p_device text,
  p_referrer_host text,
  p_country text,
  p_visitor_hash text
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_link public.short_links%rowtype;
begin
  if p_slug !~ '^[23456789a-km-np-z]{5,12}$' then
    return null;
  end if;
  select * into v_link from public.short_links where slug = p_slug and disabled_at is null;
  if not found then
    return null;
  end if;
  insert into public.link_events (link_id, practice_id, channel, device, referrer_host, country, visitor_hash)
  values (
    v_link.id,
    v_link.practice_id,
    case when p_channel = 'qr' then 'qr' else 'link' end,
    case when p_device in ('mobile', 'tablet', 'desktop', 'bot') then p_device else 'unknown' end,
    nullif(left(lower(coalesce(p_referrer_host, '')), 120), ''),
    case when p_country ~ '^[A-Z]{2}$' then p_country end,
    case when p_visitor_hash ~ '^[0-9a-f]{64}$' then p_visitor_hash end
  );
  return v_link.destination;
end;
$$;
revoke all on function public.resolve_short_link(text, text, text, text, text, text) from public;
grant execute on function public.resolve_short_link(text, text, text, text, text, text) to anon, authenticated, service_role;
