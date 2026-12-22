-- Checks the sign-off, separation and subscription rules on a real database using made-up people and practices.
-- It always ends by raising an error that carries the results, so Postgres undoes everything it did.
do $check$
declare
  own uuid := gen_random_uuid(); cli uuid := gen_random_uuid(); mkt uuid := gen_random_uuid(); oth uuid := gen_random_uuid(); fou uuid := gen_random_uuid();
  a uuid; b uuid; i uuid; r uuid; p uuid; d uuid; v text; n int; j jsonb; res text[] := '{}'; fails int := 0; fp text; decl int; t text;
begin
  insert into auth.users (id, email) values (own, 'own@check.invalid'), (cli, 'cli@check.invalid'), (mkt, 'mkt@check.invalid'), (oth, 'oth@check.invalid'), (fou, 'fou@check.invalid');
  insert into public.platform_admins (user_id) values (fou);
  insert into public.practices (name, slug, region) values ('Check A', 'check-a-' || left(own::text, 8), 'uk') returning id into a;
  insert into public.practices (name, slug, region) values ('Check B', 'check-b-' || left(own::text, 8), 'uk') returning id into b;
  insert into public.practice_members (practice_id, user_id, role) values (a, own, 'owner'), (a, cli, 'clinician'), (a, mkt, 'marketing'), (b, oth, 'owner');
  select max(id) into decl from public.notice_declarations;

  create temp table chk (n int generated always as identity, name text, ok boolean) on commit drop;
  grant all on chk to authenticated, service_role;

  -- 1. unapproved clinical post
  insert into public.content_items (practice_id, format, topic, engine, body, compliance, compliance_passed, region)
    values (a, 'carousel', 'Check', 'library', '{"caption":"Implants"}', '{"region":"uk","rating":"green","signoff":["clinical_claim"],"disclosures":[]}', true, 'uk') returning id into i;
  insert into chk (name, ok) values ('unapproved clinical post: download refused', public.content_export_check(a, i) is not null);
  begin perform set_config('role', 'service_role', true); insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values (a, i, '{instagram}', 'Implants', now() + interval '1 day', 'sandbox'); v := 'posted'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('unapproved clinical post: posting refused', v like '%only approved content%');
  begin perform set_config('role', 'service_role', true); update public.content_items set status = 'approved', approved_by = own where id = i; v := 'approved'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('server key cannot approve in someone''s name', v like '%own signed-in session%');
  begin perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', mkt)::text, true); perform set_config('role', 'authenticated', true); perform public.approve_content_item(i); v := 'approved'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('marketing cannot approve it', v like '%owner or a clinician%');
  begin perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', cli)::text, true); perform set_config('role', 'authenticated', true); perform public.approve_content_item(i); v := 'approved'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) select 'the clinician can, and is named', v = 'approved' and status = 'approved' and approved_by = cli from public.content_items where id = i;

  -- 2. editing cancels approval
  perform set_config('request.jwt.claims', '', true);
  insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values (a, i, '{instagram}', 'Implants', now() + interval '30 days', 'sandbox') returning id into p;
  update public.content_items set body = '{"caption":"Changed"}' where id = i;
  insert into chk (name, ok) select 'an edit cancels the approval', status = 'draft' and approved_by is null from public.content_items where id = i;
  insert into chk (name, ok) select 'and the queued post', status = 'cancelled' from public.scheduled_posts where id = p;

  -- 3. red
  insert into public.content_items (practice_id, format, topic, engine, body, compliance, compliance_passed, region)
    values (a, 'carousel', 'Red', 'library', '{"caption":"Botox"}', '{"region":"uk","rating":"red","signoff":["clinical_claim"],"disclosures":[]}', true, 'uk') returning id, checked_fingerprint into r, fp;
  begin perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', own)::text, true); perform set_config('role', 'authenticated', true); perform public.approve_content_item(r); v := 'approved'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('red: refused without a signature', v like '%signature first%');
  begin perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', own)::text, true); perform set_config('role', 'authenticated', true); perform public.sign_notice(r, null, fp, decl, 'Check Owner'); v := 'signed'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('red: signing needs the password again', v like '%password again%');
  begin perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', own, 'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint)))::text, true); perform set_config('role', 'authenticated', true); d := public.sign_notice(r, null, fp, decl, 'Check Owner'); perform public.approve_content_item(r); v := 'ok'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  insert into chk (name, ok) values ('red: signed, it can be downloaded', v = 'ok' and public.content_export_check(a, r) is null);
  foreach t in array array['sandbox', 'ayrshare'] loop
    begin perform set_config('role', 'service_role', true); insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values (a, r, '{instagram}', 'Botox', now() + interval '1 day', t); v := 'posted'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
    insert into chk (name, ok) values ('red: never posted (' || t || ')', v like '%never posts red%');
  end loop;
  begin perform set_config('role', 'service_role', true); update public.notice_decisions set signer_name = 'Someone' where id = d; v := 'changed'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('the signature record cannot be changed', v <> 'changed');

  -- 4. separation
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', oth)::text, true);
  foreach t in array array['practices', 'content_items', 'media_assets', 'clinical_cases', 'scheduled_posts', 'campaign_kits', 'landing_pages', 'enquiries', 'notice_decisions', 'practice_members', 'practice_clinicians', 'ai_usage', 'short_links', 'practice_brand_profiles'] loop
    perform set_config('role', 'authenticated', true);
    execute format('select count(*) from public.%I where %I <> $1', t, case when t = 'practices' then 'id' else 'practice_id' end) into n using b;
    perform set_config('role', 'none', true);
    insert into chk (name, ok) values ('another practice sees none of our ' || t, n = 0);
  end loop;
  begin perform set_config('role', 'authenticated', true); perform public.workspace_flags(a); v := 'seen'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('or our account state', v like '%not a member%');

  -- 5. accounts
  perform set_config('role', 'authenticated', true); j := public.workspace_flags(b); perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('trial: full access, no price, one month', j ->> 'access' = 'full' and j ->> 'price' is null and j ->> 'billing_state' = 'trial_active' and (j ->> 'trial_ends_at')::timestamptz between now() + interval '27 days' and now() + interval '32 days');
  update billing.practice_billing set trial_ends_at = now() - interval '1 minute' where practice_id = b;
  perform set_config('role', 'authenticated', true); j := public.workspace_flags(b); perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('trial over: paused at once', j ->> 'access' = 'paywall');
  begin perform set_config('role', 'authenticated', true); perform public.admin_start_pilot(b, current_date); v := 'started'; exception when others then v := sqlerrm; end; perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('a practice cannot start its own pilot', v like '%Only Arc%');
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', fou)::text, true); perform set_config('role', 'authenticated', true);
  perform public.admin_start_pilot(b, (now() at time zone 'Europe/London')::date); perform public.admin_set_billing_settings('{"show_prices": true}'); perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', oth)::text, true); perform set_config('role', 'authenticated', true); j := public.workspace_flags(b); perform set_config('role', 'none', true);
  insert into chk (name, ok) select 'pilot: 28 days, free, no price even with prices on', j ->> 'access' = 'full' and j ->> 'price' is null and (pilot_ends_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date = 28 from billing.practice_billing where practice_id = b;
  update billing.practice_billing set pilot_ends_at = now() - interval '1 minute' where practice_id = b;
  perform set_config('role', 'authenticated', true); j := public.workspace_flags(b); perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('pilot over: price comes from settings', j ->> 'access' = 'paywall' and j -> 'price' ->> 'pence' = '10000');
  perform billing.transition(b, 'paid_active', 'stripe_webhook', null, 'check');
  perform set_config('role', 'authenticated', true); j := public.workspace_flags(b); perform set_config('role', 'none', true);
  insert into chk (name, ok) values ('paid: full access', j ->> 'access' = 'full' and j ->> 'billing_state' = 'paid_active');
  begin update billing.settings set stripe_mode = 'live'; v := 'live'; exception when others then v := sqlerrm; end;
  insert into chk (name, ok) values ('Stripe cannot be switched to live', v <> 'live');

  select array_agg((case when ok then 'PASS ' else 'FAIL ' end) || name order by c.n), count(*) filter (where ok is not true) into res, fails from chk c;
  raise exception E'CHECKS % passed, % failed (all undone)\n%', cardinality(res) - fails, fails, array_to_string(res, E'\n');
end $check$;
