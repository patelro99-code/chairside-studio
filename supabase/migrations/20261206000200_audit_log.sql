-- Sprint 1 · Migration 2/7
-- Immutable, hash-chained audit log.
--
-- Rules:
--   * Rows are only ever written by audit.append() (SECURITY DEFINER).
--   * No role, including service_role, holds UPDATE/DELETE/TRUNCATE; triggers
--     also raise on any attempt, so even the table owner must drop a trigger
--     (itself a visible, migration-level act) to alter history.
--   * The log stores WHAT changed (table, record id, changed column names),
--     never row contents, so patient data can never leak into it.
--   * Each row's hash = sha256(previous hash | canonical row text).
--     audit.verify_chain() recomputes the chain and reports the first break.

create table audit.log (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default clock_timestamp(),
  actor_id       uuid,
  actor_role     text not null,
  practice_id    uuid,
  action         text not null check (action in ('INSERT', 'UPDATE', 'DELETE', 'EVENT')),
  table_name     text not null,
  record_id      text,
  changed_fields text[],
  details        jsonb,
  prev_hash      text,
  hash           text not null
);

create index audit_log_practice_idx on audit.log (practice_id, occurred_at desc);
create index audit_log_table_idx on audit.log (table_name, occurred_at desc);

-- Deterministic text form of a row, used both to write and to verify hashes.
create or replace function audit.canonical(
  p_prev_hash text,
  p_occurred_at timestamptz,
  p_actor_id uuid,
  p_actor_role text,
  p_practice_id uuid,
  p_action text,
  p_table_name text,
  p_record_id text,
  p_changed_fields text[],
  p_details jsonb
)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws('|',
    coalesce(p_prev_hash, 'GENESIS'),
    to_char(p_occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    coalesce(p_actor_id::text, '-'),
    p_actor_role,
    coalesce(p_practice_id::text, '-'),
    p_action,
    p_table_name,
    coalesce(p_record_id, '-'),
    coalesce(array_to_string(p_changed_fields, ','), '-'),
    coalesce(p_details::text, '-')
  );
$$;

create or replace function audit.append(
  p_practice_id uuid,
  p_action text,
  p_table_name text,
  p_record_id text,
  p_changed_fields text[] default null,
  p_details jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev   text;
  v_at     timestamptz := clock_timestamp();
  v_actor  uuid;
  v_role   text;
  v_claims jsonb;
begin
  -- Serialise writers so the chain has exactly one successor per row.
  perform pg_advisory_xact_lock(hashtext('audit.log'));

  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_actor  := nullif(v_claims ->> 'sub', '')::uuid;
  v_role   := coalesce(v_claims ->> 'role', session_user::text);

  select l.hash into v_prev from audit.log l order by l.id desc limit 1;

  insert into audit.log (
    occurred_at, actor_id, actor_role, practice_id, action, table_name,
    record_id, changed_fields, details, prev_hash, hash
  ) values (
    v_at, v_actor, v_role, p_practice_id, p_action, p_table_name,
    p_record_id, p_changed_fields, p_details, v_prev,
    encode(sha256(convert_to(audit.canonical(
      v_prev, v_at, v_actor, v_role, p_practice_id, p_action, p_table_name,
      p_record_id, p_changed_fields, p_details), 'UTF8')), 'hex')
  );
end;
$$;

-- Generic row trigger: records which columns changed, never their values.
create or replace function audit.capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new      jsonb;
  v_old      jsonb;
  v_row      jsonb;
  v_fields   text[];
  v_practice uuid;
  v_record   text;
begin
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  v_row := coalesce(v_new, v_old);

  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_fields
    from jsonb_each(v_new) n
    where n.value is distinct from (v_old -> n.key)
      and n.key not in ('updated_at', 'version');
    if v_fields is null then
      return null;  -- nothing meaningful changed
    end if;
  elsif tg_op = 'INSERT' then
    select array_agg(k order by k) into v_fields from jsonb_object_keys(v_new) k;
  end if;

  v_practice := coalesce(
    v_row ->> 'practice_id',
    case when tg_table_schema = 'public' and tg_table_name = 'practices' then v_row ->> 'id' end
  )::uuid;

  v_record := case
    when v_row ? 'id' then v_row ->> 'id'
    when v_row ? 'user_id' and v_row ? 'practice_id' then (v_row ->> 'practice_id') || ':' || (v_row ->> 'user_id')
    when v_row ? 'user_id' then v_row ->> 'user_id'
    else v_row ->> 'practice_id'
  end;

  perform audit.append(v_practice, tg_op, tg_table_schema || '.' || tg_table_name, v_record, v_fields, null);
  return null;
end;
$$;

-- Block every mutation of history.
create or replace function audit.block_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit.log is append-only (attempted %)', tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger audit_log_no_update_delete
  before update or delete on audit.log
  for each row execute function audit.block_mutation();

create trigger audit_log_no_truncate
  before truncate on audit.log
  for each statement execute function audit.block_mutation();

-- Recompute the whole chain. Returns rows checked and the first broken id (null = intact).
create or replace function audit.verify_chain()
returns table (rows_checked bigint, first_broken_id bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r          record;
  v_prev     text := null;
  v_count    bigint := 0;
  v_expected text;
begin
  for r in select * from audit.log order by id loop
    v_count := v_count + 1;
    v_expected := encode(sha256(convert_to(audit.canonical(
      v_prev, r.occurred_at, r.actor_id, r.actor_role, r.practice_id, r.action,
      r.table_name, r.record_id, r.changed_fields, r.details), 'UTF8')), 'hex');
    if r.prev_hash is distinct from v_prev or r.hash <> v_expected then
      rows_checked := v_count;
      first_broken_id := r.id;
      return next;
      return;
    end if;
    v_prev := r.hash;
  end loop;
  rows_checked := v_count;
  first_broken_id := null;
  return next;
end;
$$;

-- Privileges: read-only for service_role, nothing for anyone else.
revoke all on audit.log from public, anon, authenticated, service_role;
grant select on audit.log to service_role;

revoke execute on all functions in schema audit from public, anon, authenticated;
grant execute on function audit.verify_chain() to service_role;
