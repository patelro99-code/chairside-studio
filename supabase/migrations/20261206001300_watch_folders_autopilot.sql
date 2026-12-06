-- Sprint 6 · Watch Folder auto-sync, Autopilot feed, two-tier evidence engine.

-- Autopilot mode per practice: one-tap approval (default) or full autopilot.
alter table public.practices
  add column autopilot_mode text not null default 'one_tap' check (autopilot_mode in ('one_tap', 'full'));

-- Content engines now include the Tier 2 evidence library.
alter table public.content_items drop constraint if exists content_items_engine_check;
alter table public.content_items add constraint content_items_engine_check
  check (engine in ('bedrock', 'extractive', 'library', 'bedrock_general'));
alter table public.content_items
  add column origin text not null default 'manual' check (origin in ('manual', 'autopilot')),
  add column category text check (category in ('implants', 'bonding', 'whitening', 'hygiene', 'orthodontics', 'preventive')),
  add column autopilot_batch_id uuid;

-- One designated folder per practice. Only this folder is ever listed.
create table public.practice_watch_folders (
  practice_id uuid primary key references public.practices (id) on delete cascade,
  provider text not null check (provider in ('dropbox', 'google_drive', 'onedrive', 'sandbox')),
  connection_user_id uuid references auth.users (id) on delete set null,
  folder_id text not null check (char_length(folder_id) between 1 and 500),
  folder_name text not null check (char_length(folder_name) between 1 and 200),
  enabled boolean not null default true,
  sync_cursor text,
  last_synced_at timestamptz,
  last_error text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Each remote file is imported once (hash of provider file id; names are never stored).
create table public.watch_imports (
  id bigint generated always as identity primary key,
  practice_id uuid not null references public.practices (id) on delete cascade,
  provider text not null,
  remote_ref_hash text not null check (char_length(remote_ref_hash) = 64),
  asset_id uuid references public.media_assets (id) on delete set null,
  status text not null check (status in ('imported', 'skipped', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  unique (practice_id, provider, remote_ref_hash)
);

-- One feed card per photo: the set of designs generated from it and what autopilot decided.
create table public.autopilot_batches (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  asset_id uuid references public.media_assets (id) on delete set null,
  category text not null,
  source text not null check (source in ('watch_folder', 'upload', 'sandbox')),
  status text not null default 'ready' check (status in ('ready', 'held', 'approved', 'scheduled', 'dismissed')),
  reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null
);
create index autopilot_batches_feed on public.autopilot_batches (practice_id, created_at desc);
alter table public.content_items add constraint content_autopilot_batch_fk
  foreign key (autopilot_batch_id) references public.autopilot_batches (id) on delete set null;

create trigger practice_watch_folders_updated before update on public.practice_watch_folders
  for each row execute function private.set_updated_at();
create trigger practice_watch_folders_audit after insert or update or delete on public.practice_watch_folders
  for each row execute function audit.capture();
create trigger autopilot_batches_audit after insert or update or delete on public.autopilot_batches
  for each row execute function audit.capture();

alter table public.practice_watch_folders enable row level security;
alter table public.watch_imports enable row level security;
alter table public.autopilot_batches enable row level security;
revoke all on public.practice_watch_folders, public.watch_imports, public.autopilot_batches from anon, authenticated;

grant select (practice_id, provider, folder_name, enabled, last_synced_at, last_error, created_at) on public.practice_watch_folders to authenticated;
create policy "watch folder: members read" on public.practice_watch_folders for select to authenticated using (private.is_member(practice_id));
grant select on public.watch_imports, public.autopilot_batches to authenticated;
create policy "watch imports: members read" on public.watch_imports for select to authenticated using (private.is_member(practice_id));
create policy "autopilot: members read" on public.autopilot_batches for select to authenticated using (private.is_member(practice_id));
