-- Sprint 7 · Studio Pro tier: external design editors (Canva, Adobe Express).
-- The plan is an entitlement only; prices live in Stripe and are never shown during the pilot.

alter table billing.practice_billing
  add column plan text not null default 'studio' check (plan in ('studio', 'studio_pro')),
  add column plan_changed_at timestamptz,
  add column plan_changed_by uuid references auth.users (id);
grant update (plan, plan_changed_at, plan_changed_by) on billing.practice_billing to service_role;

-- Practices learn only their access mode and whether Pro features are on.
create or replace function public.workspace_flags(p_practice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state billing.state;
  v_plan text;
begin
  if not (private.is_member(p_practice_id) or private.is_platform_admin()) then
    raise exception 'not a member of this practice' using errcode = 'insufficient_privilege';
  end if;
  select state, plan into v_state, v_plan from billing.practice_billing where practice_id = p_practice_id;
  return jsonb_build_object(
    'show_billing', v_state in ('conversion_required', 'paid_active', 'past_due'),
    'access', case
      when v_state = 'conversion_required' then 'paywall'
      when v_state = 'cancelled' then 'read_only'
      else 'full' end,
    'billing_state', case when v_state in ('conversion_required', 'paid_active', 'past_due') then v_state::text end,
    'pro', coalesce(v_plan = 'studio_pro', false)
  );
end;
$$;

-- OAuth tokens for external editors (sealed by the app; never selectable).
create table public.editor_connections (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('canva')),
  account_label text,
  token_ciphertext text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (practice_id, user_id, provider)
);
create trigger editor_connections_updated before update on public.editor_connections
  for each row execute function private.set_updated_at();

-- Each round-trip to an editor.
create table public.content_item_edits (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices (id) on delete cascade,
  item_id uuid not null references public.content_items (id) on delete cascade,
  provider text not null check (provider in ('studio', 'canva', 'adobe_express')),
  external_design_id text,
  edit_url text check (edit_url is null or edit_url ~ '^https://'),
  status text not null default 'open' check (status in ('open', 'imported', 'failed')),
  error text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  imported_at timestamptz
);
create index content_item_edits_item on public.content_item_edits (item_id, created_at desc);

-- An externally edited design replaces the rendered frames until it is reset.
alter table public.content_items
  add column edited_export_paths text[] not null default '{}',
  add column edited_via text check (edited_via in ('canva', 'adobe_express')),
  add column edited_disclosure_confirmed boolean not null default false;

create trigger editor_connections_audit after insert or update or delete on public.editor_connections
  for each row execute function audit.capture();
create trigger content_item_edits_audit after insert or update or delete on public.content_item_edits
  for each row execute function audit.capture();

alter table public.editor_connections enable row level security;
alter table public.content_item_edits enable row level security;
revoke all on public.editor_connections, public.content_item_edits from anon, authenticated;

grant select (id, practice_id, user_id, provider, account_label, created_at) on public.editor_connections to authenticated;
create policy "editor connections: own" on public.editor_connections for select to authenticated
  using (user_id = auth.uid() and private.is_member(practice_id));
grant delete on public.editor_connections to authenticated;
create policy "editor connections: own delete" on public.editor_connections for delete to authenticated using (user_id = auth.uid());

grant select on public.content_item_edits to authenticated;
create policy "edits: members read" on public.content_item_edits for select to authenticated using (private.is_member(practice_id));
