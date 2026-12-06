-- Sprint 2 · Migration 8
-- Invite-only onboarding.
--
-- Practices are created by the Super-Admin. People join only through an
-- invitation issued by the Super-Admin or a practice owner. The membership
-- row is created at invitation time (so RLS applies from first sign-in);
-- the invitation row records who invited whom and whether they accepted.

alter table public.practices
  add column onboarding_completed_at timestamptz,
  add column contact_email text check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');

create table public.practice_invitations (
  id           uuid primary key default gen_random_uuid(),
  practice_id  uuid not null references public.practices (id) on delete cascade,
  email        text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role         public.practice_role not null,
  user_id      uuid references auth.users (id) on delete set null,
  invited_by   uuid references auth.users (id) on delete set null,
  delivery     text not null default 'link' check (delivery in ('email', 'link')),
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz,
  revoked_at   timestamptz
);

create unique index practice_invitations_open_idx
  on public.practice_invitations (practice_id, lower(email))
  where accepted_at is null and revoked_at is null;
create index practice_invitations_user_idx on public.practice_invitations (user_id);

create trigger practice_invitations_audit after insert or update or delete on public.practice_invitations
  for each row execute function audit.capture();

alter table public.practice_invitations enable row level security;
revoke all on public.practice_invitations from anon;

create policy "invitations: owners and super-admins read"
  on public.practice_invitations for select to authenticated
  using (
    private.has_role(practice_id, array['owner']::public.practice_role[])
    or private.is_platform_admin()
    or user_id = (select auth.uid())
  );

-- Inserts and updates go through server actions using the service role after
-- an explicit owner/super-admin check (the auth user must be created with the
-- Admin API). Nothing is writable directly by practice users.

-- Mark the signed-in user's open invitations as accepted (called after sign-in).
create or replace function public.accept_my_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.practice_invitations
     set accepted_at = now()
   where user_id = (select auth.uid())
     and accepted_at is null
     and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.accept_my_invitations() from public, anon;
grant execute on function public.accept_my_invitations() to authenticated;

-- Owners mark onboarding complete for their practice.
create or replace function public.complete_onboarding(p_practice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.has_role(p_practice_id, array['owner']::public.practice_role[]) or private.is_platform_admin()) then
    raise exception 'only owners can complete onboarding' using errcode = 'insufficient_privilege';
  end if;
  update public.practices set onboarding_completed_at = coalesce(onboarding_completed_at, now())
   where id = p_practice_id;
end;
$$;

revoke execute on function public.complete_onboarding(uuid) from public, anon;
grant execute on function public.complete_onboarding(uuid) to authenticated;

-- Brand guideline documents (PDF) can also live in brand-assets; allow PDFs already.
