-- Sprint 1 · Migration 1/7
-- Extensions and private schemas.
--
-- Schema layout (UK cell + control plane share one Supabase project until Phase 3):
--   public   : practice-facing tables, every one protected by RLS
--   private  : SECURITY DEFINER helper functions used by RLS policies (never exposed)
--   kb       : founder knowledge base (RAG). service_role only, never readable by practices
--   billing  : silent pilot -> paid state machine. service_role only
--   audit    : append-only, hash-chained audit log. service_role read-only

create extension if not exists vector with schema extensions;

create schema if not exists private;
create schema if not exists kb;
create schema if not exists billing;
create schema if not exists audit;

-- Lock every non-public schema down first, then grant back the minimum.
revoke all on schema private, kb, billing, audit from public;
revoke all on schema private, kb, billing, audit from anon, authenticated;

-- RLS policies run as the calling role, so authenticated users need USAGE on
-- `private` to call the helper functions. Function EXECUTE is granted per function.
grant usage on schema private to authenticated, service_role;

-- Server-side code (service_role) may use the restricted schemas.
grant usage on schema kb, billing, audit to service_role;

-- Shared trigger helper: keep updated_at current.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
