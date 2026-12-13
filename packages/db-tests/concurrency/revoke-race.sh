#!/usr/bin/env bash
# Real two-connection race tests for the consent ledger (PGlite is single-connection, so these run on a
# real Postgres). Usage: PG_BIN=/path/to/postgres/bin ./revoke-race.sh   (needs psql on PATH; runs as a
# non-root user via `sudo -u` when invoked as root). Skips pgvector (unrelated to consent).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
MIG="$HERE/../../../supabase/migrations"
SHIM="$HERE/../test/supabase-shim.sql"
PORT="${PORT:-55432}"
DATA="$(mktemp -d)"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then RUN_AS=(sudo -u "${PG_USER:-pgtest}"); chown "${PG_USER:-pgtest}" "$DATA"; fi
export LD_LIBRARY_PATH="$PG_BIN/../lib:${LD_LIBRARY_PATH:-}"
"${RUN_AS[@]}" env LD_LIBRARY_PATH="$LD_LIBRARY_PATH" "$PG_BIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
"${RUN_AS[@]}" env LD_LIBRARY_PATH="$LD_LIBRARY_PATH" "$PG_BIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp" -l "$DATA/log" -w start >/dev/null
trap '"${RUN_AS[@]}" env LD_LIBRARY_PATH="$LD_LIBRARY_PATH" "$PG_BIN/pg_ctl" -D "$DATA" -m fast stop >/dev/null; rm -rf "$DATA"' EXIT
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h /tmp -p "$PORT" -U postgres -d postgres)

export PGOPTIONS="-c client_min_messages=warning"
"${PSQL[@]}" -f "$SHIM" >/dev/null
for f in $(ls "$MIG"/*.sql | sort); do
  case "$f" in *knowledge_base.sql) continue ;; esac
  sed 's/^create extension if not exists vector with schema extensions;//' "$f" | "${PSQL[@]}" >/dev/null
done

# Seed: one practice, a clinician, a consented case, an approved clinical design with a queued post.
"${PSQL[@]}" <<'SQL' >/dev/null
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000a2', 'c@test.local');
insert into public.practices (id, name, slug) values ('10000000-0000-4000-8000-000000000001', 'Alpha', 'alpha');
insert into public.practice_members (practice_id, user_id, role) values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a2', 'clinician');
create or replace function pg_temp.seed(p_case uuid, p_item uuid, p_post uuid) returns void language plpgsql as $$
begin
  insert into public.clinical_cases (id, practice_id, case_type, before_asset_ids, after_asset_ids, status) values (p_case, '10000000-0000-4000-8000-000000000001', 'bonding', '{}', '{}', 'collecting');
  insert into public.case_consent_events (practice_id, case_id, kind, channels, photos_checked_no_full_face, signed_on, hash, hash_basis, actor)
  values ('10000000-0000-4000-8000-000000000001', p_case, 'grant', '{social}', true, current_date, repeat('a', 64), 'document_sha256', '00000000-0000-4000-8000-0000000000a2');
  update public.clinical_cases set updated_at = now() where id = p_case;
  insert into public.content_items (id, practice_id, format, topic, engine, body, case_id, status, compliance_passed) values (p_item, '10000000-0000-4000-8000-000000000001', 'carousel', 'Bonding', 'extractive', '{}', p_case, 'approved', true);
  insert into public.scheduled_posts (id, practice_id, content_item_id, platforms, caption, scheduled_for, provider, provider_post_id) values (p_post, '10000000-0000-4000-8000-000000000001', p_item, '{instagram}', 'c', now(), 'ayrshare', 'ayr-' || p_post);
end $$;
select pg_temp.seed('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001');
select pg_temp.seed('c0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002');
SQL

REVOKE_AS_CLINICIAN="select set_config('request.jwt.claims', '{\"role\":\"authenticated\",\"sub\":\"00000000-0000-4000-8000-0000000000a2\"}', true); set local role authenticated;"
fail=0
check() { if [ "$2" = "$3" ]; then echo "  ok   $1"; else echo "  FAIL $1: expected [$3] got [$2]"; fail=1; fi; }

echo "Race 1: withdrawal holds the case; a publish attempt arrives mid-transaction"
( "${PSQL[@]}" -c "begin; $REVOKE_AS_CLINICIAN select public.revoke_case_consent('c0000000-0000-4000-8000-000000000001', 'race'); select pg_sleep(2); commit;" >/dev/null ) &
A=$!
sleep 0.5
start=$(date +%s.%N)
out=$("${PSQL[@]}" -c "update public.scheduled_posts set status = 'publishing' where id = 'e0000000-0000-4000-8000-000000000001';" 2>&1 || true)
waited=$(echo "$(date +%s.%N) - $start" | bc)
wait $A
check "publish waited for the withdrawal to commit (>1s)" "$(echo "$waited > 1" | bc)" "1"
check "publish refused after withdrawal" "$(echo "$out" | grep -c '^ERROR:.*consent')" "1"
check "post ended cancel_pending (not publishing)" "$("${PSQL[@]}" -tAc "select status from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'")" "cancel_pending"

echo "Race 2: a publish already in progress; withdrawal arrives mid-transaction"
( "${PSQL[@]}" -c "begin; update public.scheduled_posts set status = 'publishing' where id = 'e0000000-0000-4000-8000-000000000002'; select pg_sleep(2); commit;" >/dev/null ) &
B=$!
sleep 0.5
start=$(date +%s.%N)
res=$("${PSQL[@]}" -tAc "begin; $REVOKE_AS_CLINICIAN select public.revoke_case_consent('c0000000-0000-4000-8000-000000000002', 'race'); commit;" 2>&1 | grep '{' || true)
waited=$(echo "$(date +%s.%N) - $start" | bc)
wait $B
check "withdrawal waited for the publish to commit (>1s)" "$(echo "$waited > 1" | bc)" "1"
check "nothing left queued to cancel" "$(echo "$res" | grep -o '"cancelled": [0-9]*')" '"cancelled": 0'
check "in-flight post returned for takedown" "$(echo "$res" | grep -c 'e0000000-0000-4000-8000-000000000002')" "1"
"${PSQL[@]}" -c "update public.scheduled_posts set status = 'published' where id = 'e0000000-0000-4000-8000-000000000002'" >/dev/null
check "completed publish flagged published_after_revoke" "$("${PSQL[@]}" -tAc "select consent_flag from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000002'")" "published_after_revoke"

exit $fail
