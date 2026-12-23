"""Drives the real built app in a browser as each person, then attacks its server directly.
Run start.ts and `next start` first (see README.md). Test only."""
import json, os, sys, urllib.request
from playwright.sync_api import sync_playwright

S = json.load(open(os.environ.get("STATE", "/tmp/arc-e2e.json")))
A, B, BASE, SHOTS = S["A"], S["B"], "http://localhost:3000", os.environ.get("SHOTS", "/tmp/shots")
os.makedirs(SHOTS, exist_ok=True)
results = []

def check(name, ok, detail=""):
    results.append((bool(ok), name, str(detail)[:140]))
    print("PASS" if ok else "FAIL", "|", name, "|", str(detail)[:140].replace("\n", " "))

def sql(q, *p):
    r = json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:54322", data=json.dumps({"sql": q, "params": list(p)}).encode())))
    if "error" in r: raise Exception(r["error"])
    return r["rows"]

def rest(token, method, path, body=None, key="sb_publishable_local_test_only_key"):
    req = urllib.request.Request(S["url"] + "/rest/v1/" + path, method=method, data=None if body is None else json.dumps(body).encode(),
        headers={"apikey": key, "authorization": "Bearer " + token, "content-type": "application/json", "prefer": "return=representation"})
    try:
        r = urllib.request.urlopen(req); return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")

item = lambda i: sql("select status, notice_rating, signoff_reasons, approved_by, approved_via from content_items where id = $1", i)[0]
posts = lambda i: sql("select status, caption from scheduled_posts where content_item_id = $1 order by created_at", i)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    def login(email):
        c = b.new_context(viewport={"width": 1280, "height": 960}); p = c.new_page()
        p.goto(BASE + "/login"); p.fill("input[name=email]", email); p.fill("input[name=password]", S["password"]); p.press("input[name=password]", "Enter")
        p.wait_for_url(lambda u: "/login" not in u); return p
    owner, clin, mkt, other, founder = (login(e) for e in ("owner@riverside.test", "clinician@riverside.test", "marketing@riverside.test", "owner@hillside.test", "founder@arc.test"))
    def go(p, path):
        r = p.goto(BASE + path); p.wait_for_load_state("networkidle"); return r
    def shot(p, name, full=False): p.screenshot(path=f"{SHOTS}/{name}.png", full_page=full)
    def create(p, topic, fmt="social_post"):
        go(p, f"/app/{A}/create"); p.check(f"input[name=format][value={fmt}]", force=True); p.fill("[name=topic]", topic)
        p.locator("form:has([name=topic]) button:not([type=button])").last.click(); p.wait_for_url("**/content/*-*"); p.wait_for_load_state("networkidle")
        return p.url.split("/")[-1].split("?")[0]
    def capture(p, click):
        """Records the server-action request a button would send, without letting it through."""
        got = {}
        def h(route):
            r = route.request
            if r.method == "POST" and r.headers.get("next-action"):
                got.update(url=r.url, body=r.post_data_buffer, headers={k: v for k, v in r.headers.items() if k in ("next-action", "content-type", "next-router-state-tree", "accept")}); route.abort()
            else: route.continue_()
        p.route("**/*", h); click(); p.wait_for_timeout(800); p.unroute("**/*"); return got
    def replay(p, req, swap=()):
        body = req["body"]
        for x, y in swap: body = body.replace(x.encode(), y.encode())
        r = p.request.post(req["url"], data=body, headers={**req["headers"], "origin": BASE}); return r.status, r.text()
    def save_caption(p, i, text):
        go(p, f"/app/{A}/content/{i}"); p.locator("label:has-text('Caption') textarea").fill(text); p.click("text=Save and check again"); p.wait_for_timeout(1500); p.wait_for_load_state("networkidle")

    print("\n1. Unapproved clinical content")
    d = create(clin, "Dental implants: what to expect")
    check("implant post needs sign-off", item(d)["signoff_reasons"] == ["clinical_claim"], item(d))
    shot(clin, "design-needs-signoff")
    for k in ("frame-0.png", "frame-0.svg"):
        r = owner.request.get(f"{BASE}/app/{A}/content/{d}/download/{k}"); check(f"direct download of {k} refused", r.status == 403, f"{r.status} {r.text()}")
    r = owner.request.get(f"{BASE}/app/{A}/content/{d}/download/frame-0.svg?inline=1"); check("on-screen preview is a small DRAFT picture, not the file", r.headers["content-type"] == "image/jpeg", r.headers["content-type"])
    open(f"{SHOTS}/draft-preview.jpg", "wb").write(r.body())
    go(owner, f"/app/{A}/content/{d}")
    appr = capture(owner, lambda: owner.click("button:has-text('Approve')"))
    st, tx = replay(mkt, appr); check("marketing calls the approve action directly: refused", item(d)["status"] == "draft", tx[-120:])
    st, tx = replay(other, appr); check("another practice calls it: refused", item(d)["status"] == "draft", st)
    st, tx = replay(b.new_context().new_page(), appr); check("signed out: refused", item(d)["status"] == "draft", st)
    go(mkt, f"/app/{A}/content/{d}"); check("marketing sees who has to approve, not a button", mkt.locator("button:has-text('Approve')").count() == 0)
    T = S["tokens"]
    st, r = rest(T["marketingA"], "POST", "rpc/approve_content_item", {"p_item_id": d}); check("database function called as marketing: refused", st >= 400, r)
    st, r = rest(T["ownerA"], "PATCH", f"content_items?id=eq.{d}", {"status": "approved"}); check("owner writes the table directly: refused", st >= 400 or r == [], r)
    SK = "sb_secret_local_test_only_key"
    st, r = rest(SK, "PATCH", f"content_items?id=eq.{d}", {"status": "approved", "approved_by": S["people"]["ownerA"]}, SK); check("even the app's server key can't approve it", st >= 400, r)
    st, r = rest(SK, "POST", "scheduled_posts", {"practice_id": A, "content_item_id": d, "platforms": ["instagram"], "caption": "x", "scheduled_for": "2027-01-10T10:00:00Z", "provider": "ayrshare"}, SK); check("even the app's server key can't post it", st >= 400, r)
    go(clin, f"/app/{A}/content/{d}"); clin.click("button:has-text('Approve')"); clin.wait_for_timeout(1500)
    check("the clinician approves it; their name is on it", item(d)["approved_by"] == S["people"]["clinicianA"], item(d))
    r = owner.request.get(f"{BASE}/app/{A}/content/{d}/download/frame-0.png"); check("now it downloads", r.status == 200 and r.headers["content-type"] == "image/png", r.status)
    open(f"{SHOTS}/approved.png", "wb").write(r.body())

    print("\n2. Editing cancels approval")
    go(owner, f"/app/{A}/content/{d}")
    shot(owner, "design-approved")
    sched = capture(owner, lambda: owner.click("text=Schedule post"))
    import re
    m = re.search(rb'name="[^"]*caption', sched["body"]); check("the schedule form no longer sends a caption", m is None)
    replay(owner, sched); check("approved post is queued", [p["status"] for p in posts(d)] == ["queued"], posts(d))
    save_caption(owner, d, "Changed after approval. Implants replace missing teeth.")
    check("edit sends it back to draft", item(d)["status"] == "draft", item(d))
    check("and cancels the queued post", [p["status"] for p in posts(d)] == ["cancelled"], posts(d))
    r = owner.request.get(f"{BASE}/app/{A}/content/{d}/download/frame-0.png"); check("and stops the download", r.status == 403, r.text())
    replay(owner, sched); check("replaying the old schedule request posts nothing", [p["status"] for p in posts(d)] == ["cancelled"], posts(d))

    print("\n3. Red items")
    e = create(owner, "Meet our reception team")
    save_caption(owner, e, "Come and say hello to Sam on reception. Botox is now available from the best clinic in town.")
    check("Botox is rated red", item(e)["notice_rating"] == "red", item(e))
    go(owner, f"/app/{A}/content/{e}"); shot(owner, "red-notice", True)
    check("approve is locked until it's dealt with", owner.locator("button:has-text('Approve')").is_disabled())
    owner.click("text=Switch wording"); owner.wait_for_selector("text=The compliant version changes this"); shot(owner, "switch-wording", True)
    owner.click("button:has-text('Sign and take responsibility')"); owner.wait_for_selector("input[type=password]")
    owner.check("#notice input[type=checkbox]"); owner.fill("#notice input[autocomplete=name]", "Dr Olive Owner"); owner.fill("#notice input[type=password]", "wrong-password")
    shot(owner, "sign", True)
    signreq = capture(owner, lambda: owner.locator("#notice form button").click())
    st, tx = replay(clin, signreq, [("wrong-password", S["password"])]); check("a clinician can't sign for the practice", not sql("select 1 from notice_decisions where item_id = $1", e), st)
    st, tx = replay(owner, signreq); check("wrong password: not signed", not sql("select 1 from notice_decisions where item_id = $1", e), tx[-90:])
    replay(owner, signreq, [("wrong-password", S["password"])])
    rec = sql("select signer_name, rating, declaration_id, declaration_text, created_at, draft->'body'->>'caption' as caption, notices->'findings'->0->'source'->>'url' as source from notice_decisions where item_id = $1", e)
    check("signature records name, time, exact draft, source and version", rec and rec[0]["signer_name"] == "Dr Olive Owner" and "Botox" in rec[0]["caption"] and rec[0]["source"] and "Riverside Dental" in rec[0]["declaration_text"], rec)
    go(owner, f"/app/{A}/content/{e}"); owner.click("button:has-text('Approve')"); owner.wait_for_timeout(1500); go(owner, f"/app/{A}/content/{e}"); shot(owner, "red-signed", True)
    check("signed red item can be approved for download", item(e)["status"] == "approved")
    r = owner.request.get(f"{BASE}/app/{A}/content/{e}/download/frame-0.png"); check("and downloaded", r.status == 200, r.status)
    st, tx = replay(owner, sched, [(d, e)]); check("schedule action aimed at the red item: refused", posts(e) == [], tx[-120:])
    st, r = rest(SK, "POST", "scheduled_posts", {"practice_id": A, "content_item_id": e, "platforms": ["instagram"], "caption": "x", "scheduled_for": "2027-01-10T10:00:00Z", "provider": "sandbox"}, SK); check("server key posting the red item: refused", st >= 400, r)
    go(owner, f"/studio/{A}/notices"); shot(owner, "notice-history", True); owner.click("button:has-text('Withdraw')"); owner.wait_for_timeout(1200)
    check("withdrawing keeps the first record and cancels approval", [x["kind"] for x in sql("select kind from notice_decisions where item_id = $1 order by seq", e)] == ["signed", "withdrawn"] and item(e)["status"] == "draft")
    go(owner, f"/app/{A}/content/{e}"); owner.click("text=Switch wording"); owner.click("text=Use this wording"); owner.wait_for_timeout(1500)
    check("switching wording makes it green and is recorded", item(e)["notice_rating"] == "green" and sql("select count(*)::int as n from notice_decisions where item_id = $1 and kind = 'switched'", e)[0]["n"] == 1, item(e))
    save_caption(owner, e, "★★★★★ “They changed my life, honestly” – Sarah T.")
    go(owner, f"/app/{A}/content/{e}"); check("an invented review offers no signature at all", owner.locator("button:has-text('Sign and take')").count() == 0 and owner.locator("text=can't be signed away").count() > 0); shot(owner, "protected-rule", True)

    print("\n4. One practice can't see another")
    for path in (f"/studio/{A}", f"/app/{A}/content/{d}", f"/studio/{A}/notices", f"/app/{A}/media", f"/studio/{A}/enquiries", f"/app/{A}/billing"):
        r = go(other, path); check(f"Hillside opens Riverside's {path.split('/')[-1][:12] if 'content' not in path else 'design'}: not found", r.status == 404 and "Riverside" not in other.content(), r.status)
    r = other.request.get(f"{BASE}/app/{A}/content/{d}/download/frame-0.svg?inline=1"); check("nor its pictures", r.status == 404, r.status)
    tables = ["content_items", "media_assets", "clinical_cases", "case_consent_events", "scheduled_posts", "campaign_kits", "landing_pages", "enquiries", "notice_decisions", "practice_members", "practice_clinicians", "ai_usage", "short_links", "vault_patients"]
    leaks = {t: r for t in tables for st, r in [rest(T["ownerB"], "GET", f"{t}?select=*&practice_id=eq.{A}")] if st < 400 and r}
    check(f"{len(tables)} tables read directly as Hillside: no Riverside rows", not leaks, list(leaks))
    st, r = rest(T["ownerB"], "GET", "practices?select=name"); check("Hillside can list only itself", [x["name"] for x in r] == ["Hillside Dental"], r)

    print("\n5. Trial, pilot and paid")
    go(other, f"/studio/{B}"); check("trial: full access, end date shown, no price", "Your free month runs until" in other.content() and "£" not in other.inner_text("body")); shot(other, "trial")
    r = go(other, f"/app/{B}/billing"); check("trial: no billing screen", r.status == 404)
    sql("update billing.practice_billing set trial_ends_at = now() - interval '1 minute' where practice_id = $1", B)
    go(other, f"/studio/{B}"); check("trial over: workspace pauses at once", "Your free period has finished" in other.content()); shot(other, "trial-over")
    go(other, f"/app/{B}/billing"); check("no price and no pay button while prices are off", "£" not in other.inner_text("body") and other.locator("form button").count() == 0)
    r = go(other, "/admin/settings"); check("a practice can't open Arc's settings", r.status == 404)
    go(founder, f"/admin/practices/{B}"); shot(founder, "admin-practice"); 
    pilot = capture(founder, lambda: founder.click("button:has-text('Start pilot')"))
    replay(other, pilot); check("a practice can't start its own pilot", sql("select billing.effective_state(b)::text as s from billing.practice_billing b where practice_id = $1", B)[0]["s"] == "conversion_required")
    go(founder, f"/admin/practices/{B}"); founder.click("button:has-text('Start pilot')"); founder.wait_for_timeout(1500)
    x = sql("select b.state::text as state, p.region, (b.pilot_ends_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date as days from billing.practice_billing b join practices p on p.id = b.practice_id where p.id = $1", B)[0]
    check("you start the pilot: 28 full days, UK", x == {"state": "pilot_active", "region": "uk", "days": 28}, x)
    go(founder, "/admin/settings"); shot(founder, "admin-settings", True); founder.check("input[name=show_prices]"); founder.locator("form:has(input[name=price]) button").click(); founder.wait_for_timeout(1200)
    go(other, f"/studio/{B}"); r = go(other, f"/app/{B}/billing"); check("pilot: no price or billing screen even with prices on", r.status == 404)
    sql("update billing.practice_billing set pilot_ends_at = now() - interval '1 minute' where practice_id = $1", B)
    go(other, f"/app/{B}/billing"); check("pilot over: price comes from settings", "£100 per month" in other.inner_text("body")); shot(other, "pilot-over-billing")
    check("no simulated payment for practices", other.locator("button:has-text('Simulate')").count() == 0)
    sql("select billing.transition($1, 'paid_active', 'stripe_webhook', null, 'test')", B)
    go(other, f"/studio/{B}"); check("paid: full access again", "free period has finished" not in other.content())
    r = other.request.post(f"{BASE}/api/webhooks/stripe", data="{}"); check("Stripe webhook refuses unsigned messages", r.status in (400, 503), r.status)

    print("\n6. Autopilot and treatment pages")
    sql("update practices set autopilot_mode = 'full' where id = $1", A)
    go(owner, f"/studio/{A}"); shot(owner, "studio-home", True)
    owner.click("button:has-text('Settings')"); owner.click("text=Make this week's pack now"); owner.wait_for_timeout(9000)
    made = sql("select status, notice_rating, signoff_reasons, approved_via from content_items where practice_id = $1 and kit_id is not null", A)
    check("weekly autopilot made drafts", len(made) >= 3, len(made))
    check("and approved nothing clinical, amber or red by itself", all(m["status"] != "approved" or (m["notice_rating"] == "green" and not m["signoff_reasons"] and m["approved_via"] == "autopilot") for m in made), made)
    go(owner, f"/studio/{A}"); shot(owner, "studio-kit", True)
    go(clin, f"/studio/{A}/enquiries"); clin.locator("select").first.select_option("implants"); clin.locator("button:has-text('Create'), button:has-text('Draft'), button:has-text('New')").last.click(); clin.wait_for_url("**/pages/*"); clin.wait_for_load_state("networkidle")
    page = clin.url.split("/")[-1]; slug = sql("select slug from landing_pages where id = $1", page)[0]["slug"]; shot(clin, "treatment-page")
    r = clin.request.get(f"{BASE}/t/{slug}"); check("an unapproved treatment page isn't public", r.status == 404, r.status)
    pub = capture(clin, lambda: clin.click("button:has-text('Approve and publish')"))
    replay(mkt, pub); check("marketing can't publish it by calling the server", sql("select status from landing_pages where id = $1", page)[0]["status"] == "draft")
    go(clin, f"/studio/{A}/enquiries/pages/{page}"); clin.click("button:has-text('Approve and publish')"); clin.wait_for_timeout(1500)
    r = clin.request.get(f"{BASE}/t/{slug}"); check("the clinician publishes it", r.status == 200, r.status)

    print("\n7. Problems found on the live site, 23 December 2026")
    go(owner, f"/studio/{A}")
    old = create(owner, "Waiting room tv on implant maintenance", "tv_video")
    # Exactly how the live drafts looked: checked before the release, while NHS status was missing.
    sql("""update content_items set compliance = '{"passed":false,"region":"uk","status":"needs_revision","summary":"Needs revision: 1 issue (nhs).","findings":[{"rule":"uk.nhs_status","severity":"block","message":"State whether treatment is NHS, private or both (GDC guidance on advertising).","category":"nhs","fix":"Set NHS/private status in Practice details."}],"disclosures":["Riverside Dental"]}', compliance_passed = false where id = $1""", old)
    go(owner, f"/app/{A}/content/{old}"); t = owner.inner_text("#notice")
    check("old design opens with today's result, not 'can't be signed away'", "can't be signed away" not in t and "Green" in t, t)
    check("and the NHS warning is gone once the status is set", "State whether treatment is NHS" not in t)
    check("and Approve works on first view", owner.locator("button:has-text('Approve')").first.is_enabled())
    check("no evidence is claimed when no source is recorded", "No source is recorded" in owner.inner_text("body") and "peer-reviewed" not in owner.inner_text("body") and "extractor" not in owner.inner_text("body"))
    sql("update practices set nhs_status = null where id = $1", A)
    go(owner, f"/app/{A}/content/{old}"); t = owner.inner_text("#notice")
    check("NHS status really missing: amber, with its reason and source", "Amber notice" in t and "NHS, private or both" in t and "Source:" in t and "can't be signed away" not in t, t)
    check("and the owner can sign it", owner.locator("#notice button:has-text('Sign and take responsibility')").count() == 1)
    check("but can't approve before signing", not owner.locator("button:has-text('Approve')").first.is_enabled())
    sql("update practices set nhs_status = 'mixed' where id = $1", A)
    go(clin, f"/studio/{A}/enquiries"); clin.locator("select").first.select_option("bonding"); clin.locator("button:has-text('Create'), button:has-text('Draft'), button:has-text('New')").last.click(); clin.wait_for_url("**/pages/*-*"); clin.wait_for_load_state("networkidle")
    pg = clin.url.split("/")[-1]; pslug = sql("select slug from landing_pages where id = $1", pg)[0]["slug"]
    sql("""update landing_pages set compliance = '{"passed":true,"region":"uk","status":"needs_clinician_signoff","findings":[],"disclosures":["Riverside Dental"]}' where id = $1""", pg)
    go(clin, f"/studio/{A}/enquiries/pages/{pg}")
    check("old treatment page opens with a real result", "Green" in clin.inner_text("#notice"), clin.inner_text("#notice"))
    check("and Approve and publish works on first view", clin.locator("button:has-text('Approve and publish')").is_enabled())
    clin.click("button:has-text('Approve and publish')"); clin.wait_for_timeout(1500)
    go(clin, f"/t/{pslug}"); tels = [a.get_attribute("href") for a in clin.locator("a[href^='tel:']").all()]
    check("emergency numbers can be tapped", {"tel:01234567890", "tel:111", "tel:999"} <= set(tels), tels)
    team = create(mkt, "Meet our reception team"); it = item(team)
    body = sql("select body from content_items where id = $1", team)[0]["body"]
    check("the reception post is about reception", "Meet our reception team" in json.dumps(body) and "check-up" not in json.dumps(body).lower(), body["caption"])
    check("and isn't treated as a clinical claim", it["signoff_reasons"] == [] and it["notice_rating"] == "green", it)
    go(mkt, f"/app/{A}/create"); mkt.check("input[name=format][value=social_post]", force=True); mkt.fill("[name=topic]", "Mouthguards for rugby"); mkt.locator("form:has([name=topic]) button:not([type=button])").last.click(); mkt.wait_for_timeout(2500)
    check("a request Arc can't write is refused, not swapped", "hasn't made a draft" in mkt.inner_text("body") and not sql("select 1 from content_items where topic = 'Mouthguards for rugby'"))
    print("\n8. Leaflet and newsletter previews open inside Arc")
    for fmt, kind in (("leaflet", "leaflet.pdf"), ("newsletter", "newsletter.html")):
        i = create(clin, "Dental implants", fmt); go(clin, f"/app/{A}/content/{i}")
        src = clin.locator("iframe").first.get_attribute("src"); r = clin.request.get(BASE + src)
        check(f"{fmt} preview: loads, and only Arc may frame it", r.status == 200 and r.headers.get("x-frame-options") == "SAMEORIGIN", f"{r.status} {r.headers.get('x-frame-options')}")
        check(f"{fmt} preview: the browser doesn't block it", not any(f.url.startswith("chrome-error") for f in clin.frames), [f.url[-40:] for f in clin.frames])
    check("other pages still can't be framed at all", clin.request.get(BASE + "/login").headers.get("x-frame-options") == "DENY")
    b.close()

bad = [r for r in results if not r[0]]
print(f"\n{len(results) - len(bad)} passed, {len(bad)} failed")
json.dump([{"ok": o, "name": n, "detail": x} for o, n, x in results], open(f"{SHOTS}/results.json", "w"), indent=1)
sys.exit(bool(bad))
