-- Sprint 1 · Migration 3/7
-- Multi-tenant core: practices, profiles, memberships, platform super-admins.
--
-- Roles:
--   Super-Admin       -> row in public.platform_admins (you)
--   Practice Owner    -> practice_members.role = 'owner'
--   Clinician         -> practice_members.role = 'clinician'
--   Marketing Staff   -> practice_members.role = 'marketing'
-- ('vault_officer' is added with the Clinical Vault in Sprint 3.)

create type public.practice_role as enum ('owner', 'clinician', 'marketing');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.practices (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 200),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  region      text not null default 'uk' check (region in ('uk', 'eu', 'br', 'us', 'au')),
  locale      text not null default 'en-GB' check (locale in ('en-GB', 'en-US', 'en-AU', 'pt-PT', 'pt-BR')),
  timezone    text not null default 'Europe/London',
  currency    text not null default 'GBP' check (currency in ('GBP', 'EUR', 'BRL', 'USD', 'AUD')),
  paper_size  text not null default 'A4' check (paper_size in ('A4', 'A5', 'LETTER')),
  nhs_status  text check (nhs_status in ('nhs', 'mixed', 'private')),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  full_name            text check (full_name is null or char_length(full_name) <= 200),
  registration_body    text check (registration_body in ('GDC', 'OMD', 'CRO', 'NYSED', 'AHPRA')),
  registration_number  text check (registration_number is null or char_length(registration_number) <= 50),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create table public.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table public.practice_members (
  practice_id  uuid not null references public.practices (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         public.practice_role not null,
  created_at   timestamptz not null default now(),
  primary key (practice_id, user_id)
);

create index practice_members_user_idx on public.practice_members (user_id);

-- ---------------------------------------------------------------------------
-- RLS helper functions (SECURITY DEFINER so policies don't recurse)
-- ---------------------------------------------------------------------------

create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins a where a.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_member(p_practice_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.practice_members m
    where m.practice_id = p_practice_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.has_role(p_practice_id uuid, p_roles public.practice_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.practice_members m
    where m.practice_id = p_practice_id
      and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
  );
$$;

create or replace function private.shares_practice(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.practice_members mine
    join public.practice_members theirs on theirs.practice_id = mine.practice_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user_id
  );
$$;

-- Safe uuid cast for storage paths (returns null instead of raising).
create or replace function private.try_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_text::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

-- A practice's data region is fixed at creation (data residency).
create or replace function private.block_region_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.region is distinct from old.region then
    raise exception 'practices.region cannot change after creation'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger practices_region_immutable
  before update on public.practices
  for each row execute function private.block_region_change();

-- Every practice keeps at least one owner.
create or replace function private.keep_one_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from public.practices p where p.id = old.practice_id)
     and not exists (
       select 1 from public.practice_members m
       where m.practice_id = old.practice_id
         and m.role = 'owner'
         and m.user_id <> old.user_id
     )
  then
    raise exception 'a practice must keep at least one owner'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger practice_members_keep_owner
  before update or delete on public.practice_members
  for each row execute function private.keep_one_owner();

-- Create a profile row for every new auth user.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, nullif(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create trigger practices_updated_at before update on public.practices
  for each row execute function private.set_updated_at();
create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

-- Audit every change to tenancy and roles.
create trigger practices_audit after insert or update or delete on public.practices
  for each row execute function audit.capture();
create trigger practice_members_audit after insert or update or delete on public.practice_members
  for each row execute function audit.capture();
create trigger platform_admins_audit after insert or update or delete on public.platform_admins
  for each row execute function audit.capture();
create trigger profiles_audit after update on public.profiles
  for each row execute function audit.capture();

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------

alter table public.practices        enable row level security;
alter table public.profiles         enable row level security;
alter table public.platform_admins  enable row level security;
alter table public.practice_members enable row level security;

-- Anonymous visitors get nothing.
revoke all on public.practices, public.profiles, public.platform_admins, public.practice_members from anon;

-- practices
create policy "practices: members and super-admins read"
  on public.practices for select to authenticated
  using (private.is_member(id) or private.is_platform_admin());

create policy "practices: super-admins create"
  on public.practices for insert to authenticated
  with check (private.is_platform_admin());

create policy "practices: owners and super-admins update"
  on public.practices for update to authenticated
  using (private.has_role(id, array['owner']::public.practice_role[]) or private.is_platform_admin())
  with check (private.has_role(id, array['owner']::public.practice_role[]) or private.is_platform_admin());

create policy "practices: super-admins delete"
  on public.practices for delete to authenticated
  using (private.is_platform_admin());

-- profiles
create policy "profiles: self, colleagues and super-admins read"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_practice(id) or private.is_platform_admin());

create policy "profiles: self update"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- platform_admins: you can only see whether *you* are one. Writes are service_role only.
create policy "platform_admins: read own row"
  on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()));

-- practice_members
create policy "members: colleagues and super-admins read"
  on public.practice_members for select to authenticated
  using (private.is_member(practice_id) or private.is_platform_admin());

create policy "members: owners and super-admins add"
  on public.practice_members for insert to authenticated
  with check (private.has_role(practice_id, array['owner']::public.practice_role[]) or private.is_platform_admin());

create policy "members: owners and super-admins change"
  on public.practice_members for update to authenticated
  using (private.has_role(practice_id, array['owner']::public.practice_role[]) or private.is_platform_admin())
  with check (private.has_role(practice_id, array['owner']::public.practice_role[]) or private.is_platform_admin());

create policy "members: owners and super-admins remove"
  on public.practice_members for delete to authenticated
  using (private.has_role(practice_id, array['owner']::public.practice_role[]) or private.is_platform_admin());
