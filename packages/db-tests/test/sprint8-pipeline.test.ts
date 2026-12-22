import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
/** Record a consent grant in the ledger (as the DB owner, like a migration would). */
const grantConsent = async (practiceId: string, caseId: string, actor: string, opts: { channels?: string[]; fullFace?: boolean } = {}) => {
  await db.query(
    `insert into public.case_consent_events (practice_id, case_id, kind, channels, includes_full_face, photos_checked_no_full_face, signed_on, hash, hash_basis, form_version, actor)
     values ($1, $2, 'grant', $3, $4, true, current_date, repeat('a', 64), 'canonical_attestation_sha256', 'test', $5)`,
    [practiceId, caseId, opts.channels ?? ["social", "web", "email", "print", "in_practice"], opts.fullFace ?? false, actor],
  );
  await db.query(`update public.clinical_cases set updated_at = now() where id = $1`, [caseId]);
};

const hash = (n: number) => n.toString(16).padStart(64, "0");
let connA: string;
let founderConn: string;
let mapA: string;
let photo1: string;
let photo2: string;
let patient: string;

const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  connA = (await one<{ id: string }>(
    `insert into public.cloud_connections (owner_kind, practice_id, connected_by, provider, account_label, account_ref_hash, token_ciphertext, live, webhook)
     values ('practice', $1, $2, 'dropbox', 'reception@practice-a', $3, 'SEALED', true, '{"secret":"x"}') returning id`,
    [s.practiceA, s.ids.ownerA, hash(1)],
  )).id;
  founderConn = (await one<{ id: string }>(
    `insert into public.cloud_connections (owner_kind, connected_by, provider, account_label, account_ref_hash, token_ciphertext, live)
     values ('founder', $1, 'google_drive', 'founder@drive', $2, 'SEALED', true) returning id`,
    [s.ids.admin, hash(2)],
  )).id;
  mapA = (await one<{ id: string }>(
    `insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name, sync_cursor) values ($1, $2, 'id:abc', '/Consented Cases', 'CURSOR') returning id`,
    [connA, s.practiceA],
  )).id;
  const asset = async (n: string) =>
    (await one<{ id: string }>(
      `insert into public.media_assets (practice_id, source, original_path, status, sha256) values ($1, 'dropbox', $2, 'ready', $3) returning id`,
      [s.practiceA, `${s.practiceA}/${n}.jpg`, `sha-${n}`],
    )).id;
  photo1 = await asset("p1");
  photo2 = await asset("p2");
  await db.query(
    `insert into public.practice_vault (practice_id, enabled, wrapped_kek, mk_fingerprint, mk_source, enabled_at) values ($1, true, 'K', 'fp', 'sandbox', now())`,
    [s.practiceA],
  );
  patient = (await one<{ id: string }>(
    `insert into public.vault_patients (practice_id, ref_hash, label, wrapped_dek, kek_fingerprint) values ($1, 'h1', 'Patient 0001', 'D', 'fp') returning id`,
    [s.practiceA],
  )).id;
});

describe("cloud connections & folder mappings", () => {
  it("never exposes tokens, webhook secrets or sync cursors", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select token_ciphertext from public.cloud_connections`))).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.admin), (tx) => tx.query(`select webhook from public.cloud_connections`))).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select sync_cursor from public.folder_mappings`))).rejects.toThrow(/permission denied/);
  });

  it("practices see only their own accounts; the founder sees all, including founder-owned", async () => {
    const a = await as(user(s.ids.clinicianA), (tx) => tx.query<{ account_label: string }>(`select account_label from public.cloud_connections`));
    expect(a.rows.map((r) => r.account_label)).toEqual(["reception@practice-a"]);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.cloud_connections`))).rows).toHaveLength(0);
    expect((await as(user(s.ids.admin), (tx) => tx.query(`select id from public.cloud_connections`))).rows).toHaveLength(2);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.folder_mappings`))).rows).toHaveLength(0);
    expect((await as(user(s.ids.ownerA), (tx) => tx.query(`select folder_name from public.folder_mappings`))).rows).toEqual([{ folder_name: "/Consented Cases" }]);
  });

  it("only the server maps folders", async () => {
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name) values ($1, $2, 'x', 'x')`, [connA, s.practiceA])),
    ).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.cloud_connections set status = 'revoked'`))).rejects.toThrow(/permission denied/);
  });

  it("a practice-owned account can never feed another practice; founder accounts can feed any", async () => {
    await expect(
      db.query(`insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name) values ($1, $2, 'id:other', '/Other')`, [connA, s.practiceB]),
    ).rejects.toThrow(/own practice/);
    await db.query(`insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name) values ($1, $2, 'f1', '/Practice B cases')`, [founderConn, s.practiceB]);
    // One folder → one practice.
    await expect(
      db.query(`insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name) values ($1, $2, 'f1', '/Practice B cases')`, [founderConn, s.practiceA]),
    ).rejects.toThrow(/unique/);
  });

  it("owner and practice must agree, and live accounts need credentials", async () => {
    await expect(db.query(`insert into public.cloud_connections (owner_kind, provider, token_ciphertext) values ('practice', 'dropbox', 'x')`)).rejects.toThrow(/check/);
    await expect(db.query(`insert into public.cloud_connections (owner_kind, practice_id, provider) values ('practice', $1, 'onedrive')`, [s.practiceA])).rejects.toThrow(/check/);
  });

  it("revoked connections cannot feed enabled folders", async () => {
    const c = (await one<{ id: string }>(
      `insert into public.cloud_connections (owner_kind, practice_id, provider, account_ref_hash, token_ciphertext, status) values ('practice', $1, 'onedrive', $2, 'S', 'revoked') returning id`,
      [s.practiceA, hash(3)],
    )).id;
    await expect(db.query(`insert into public.folder_mappings (connection_id, practice_id, folder_id, folder_name) values ($1, $2, 'o1', '/x')`, [c, s.practiceA])).rejects.toThrow(/revoked/);
  });

  it("computes mapping health", async () => {
    const h = async (enabled: boolean, synced: string | null, err: string | null, status = "active") =>
      (await one<{ h: string }>(`select public.folder_mapping_health($1, $2::timestamptz, $3, $4) as h`, [enabled, synced, err, status])).h;
    expect(await h(true, new Date().toISOString(), null)).toBe("green");
    expect(await h(true, new Date(Date.now() - 3600_000).toISOString(), null)).toBe("amber");
    expect(await h(true, new Date().toISOString(), "boom")).toBe("red");
    expect(await h(true, new Date().toISOString(), null, "needs_reconnect")).toBe("red");
    expect(await h(true, null, null)).toBe("pending");
    expect(await h(false, null, "x")).toBe("paused");
  });
});

describe("ingestion jobs", () => {
  it("are idempotent per practice + remote file", async () => {
    const ins = `insert into public.ingestion_jobs (practice_id, mapping_id, provider, trigger, remote_ref_hash) values ($1, $2, 'dropbox', $3, $4) on conflict do nothing returning id`;
    expect((await db.query(ins, [s.practiceA, mapA, "webhook", hash(10)])).rows).toHaveLength(1);
    expect((await db.query(ins, [s.practiceA, mapA, "poll", hash(10)])).rows).toHaveLength(0);
  });

  it("move forward one step at a time, fail from any open step, and retry from new", async () => {
    const id = (await one<{ id: string }>(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash) values ($1, 'dropbox', 'poll', $2) returning id`, [s.practiceA, hash(11)])).id;
    const set = (st: string) => db.query(`update public.ingestion_jobs set status = $2 where id = $1`, [id, st]);
    await expect(set("classified")).rejects.toThrow(/cannot move/);
    await set("cleaned");
    await set("failed");
    await expect(set("paired")).rejects.toThrow(/retried from new/);
    await set("new");
    const r = await one<{ attempts: number; finished_at: string | null }>(`select attempts, finished_at from public.ingestion_jobs where id = $1`, [id]);
    expect(r).toEqual({ attempts: 1, finished_at: null });
    for (const st of ["cleaned", "classified", "paired", "done"]) await set(st);
    await expect(set("failed")).rejects.toThrow(/already done/);
  });

  it("are visible to the founder only", async () => {
    expect((await as(user(s.ids.ownerA), (tx) => tx.query(`select id from public.ingestion_jobs`))).rows).toHaveLength(0);
    expect((await as(user(s.ids.admin), (tx) => tx.query(`select id from public.ingestion_jobs`))).rows.length).toBeGreaterThan(0);
  });
});

describe("clinical cases: consent gate & photo lock", () => {
  let caseId: string;

  it("clinical cases cannot be generated without consent, and status is derived", async () => {
    caseId = (await one<{ id: string }>(
      `insert into public.clinical_cases (practice_id, case_type, before_asset_ids, after_asset_ids, consent_status) values ($1, 'bonding', $2, $3, 'recorded') returning id`,
      [s.practiceA, [photo1], [photo2]],
    )).id;
    expect((await one<{ consent_status: string }>(`select consent_status from public.clinical_cases where id = $1`, [caseId])).consent_status).toBe("missing");
    await expect(db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [caseId])).rejects.toThrow(/Consent gate/);
  });

  it("unclassified cases are treated as clinical", async () => {
    await expect(db.query(`insert into public.clinical_cases (practice_id, status) values ($1, 'generating')`, [s.practiceA])).rejects.toThrow(/Consent gate/);
  });

  it("team/lifestyle needs no patient consent", async () => {
    const r = await one<{ consent_status: string; is_clinical: boolean }>(
      `insert into public.clinical_cases (practice_id, case_type, status) values ($1, 'team_lifestyle', 'ready') returning consent_status, is_clinical`,
      [s.practiceA],
    );
    expect(r).toEqual({ consent_status: "not_required", is_clinical: false });
  });

  it("only a clinician or owner of the practice can attest consent, and attesting alone isn't consent", async () => {
    await expect(db.query(`update public.clinical_cases set consent_attested_by = $2 where id = $1`, [caseId, s.ids.marketingA])).rejects.toThrow(/clinician or owner/);
    await expect(db.query(`update public.clinical_cases set consent_attested_by = $2 where id = $1`, [caseId, s.ids.ownerB])).rejects.toThrow(/clinician or owner/);
    await expect(db.query(`update public.clinical_cases set consent_attested_by = $2, status = 'ready' where id = $1`, [caseId, s.ids.clinicianA])).rejects.toThrow(/Consent gate/);
    await grantConsent(s.practiceA, caseId, s.ids.clinicianA);
    await db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [caseId]);
    expect((await one<{ consent_status: string }>(`select consent_status from public.clinical_cases where id = $1`, [caseId])).consent_status).toBe("recorded");
  });

  it("a vault patient counts only once their consent is recorded", async () => {
    const c = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, vault_patient_id) values ($1, 'full_arch', $2) returning id`, [s.practiceA, patient])).id;
    await expect(db.query(`update public.clinical_cases set status = 'generating' where id = $1`, [c])).rejects.toThrow(/Consent gate/);
    await db.query(`update public.vault_patients set consent_recorded_at = now() where id = $1`, [patient]);
    await db.query(`update public.clinical_cases set status = 'generating' where id = $1`, [c]);
    await expect(db.query(`insert into public.clinical_cases (practice_id, vault_patient_id) values ($1, $2)`, [s.practiceB, patient])).rejects.toThrow(/another practice/);
  });

  it("locks before/after photos: crop, rotate, mirror and redaction only", async () => {
    const lock = await db.query<{ clinical_lock: boolean }>(`select clinical_lock from public.media_assets where id = any($1) order by id`, [[photo1, photo2]]);
    expect(lock.rows.every((r) => r.clinical_lock)).toBe(true);
    await db.query(`update public.media_assets set edit_recipe = '{"crop":{"x":0,"y":0,"w":1,"h":1},"rotate":90,"flip":true}' where id = $1`, [photo1]);
    await expect(db.query(`update public.media_assets set edit_recipe = '{"crop":null,"brightness":1.2}' where id = $1`, [photo1])).rejects.toThrow(/never retouched/);
    await expect(db.query(`update public.media_assets set clinical_lock = false where id = $1`, [photo1])).rejects.toThrow(/cannot be removed/);
    // Labels still editable.
    await db.query(`update public.media_assets set title = 'Bonding before' where id = $1`, [photo1]);
  });

  it("members see their own practice's cases only", async () => {
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.clinical_cases`))).rows.length).toBeGreaterThan(0);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.clinical_cases`))).rows).toHaveLength(0);
  });
});

describe("campaign kits", () => {
  let clinicalCase: string;
  let teamCase: string;

  beforeAll(async () => {
    clinicalCase = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type) values ($1, 'invisalign') returning id`, [s.practiceA])).id;
    await grantConsent(s.practiceA, clinicalCase, s.ids.clinicianA);
    teamCase = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type) values ($1, 'team_lifestyle') returning id`, [s.practiceA])).id;
  });

  it("inherit clinical status from their case, which cannot be overridden", async () => {
    const k = await one<{ is_clinical: boolean }>(
      `insert into public.campaign_kits (practice_id, case_id, title, is_clinical, formats) values ($1, $2, 'Invisalign case', false, '{carousel,gbp_post}') returning is_clinical`,
      [s.practiceA, clinicalCase],
    );
    expect(k.is_clinical).toBe(true);
    await expect(db.query(`insert into public.campaign_kits (practice_id, title, formats) values ($1, 'x', '{tiktok}')`, [s.practiceA])).rejects.toThrow(/check/);
    await expect(db.query(`insert into public.campaign_kits (practice_id, case_id, title) values ($1, $2, 'x')`, [s.practiceB, clinicalCase])).rejects.toThrow(/another practice/);
  });

  it("only the owner or a clinician can approve a clinical kit; marketing, autopilot and outsiders can't", async () => {
    const id = (await one<{ id: string }>(`insert into public.campaign_kits (practice_id, case_id, title, status) values ($1, $2, 'Aligners', 'ready_for_review') returning id`, [s.practiceA, clinicalCase])).id;
    await expect(db.query(`update public.campaign_kits set status = 'approved', approved_via = 'clinician', approved_by = $2 where id = $1`, [id, s.ids.ownerB])).rejects.toThrow(/clinician of this practice/);
    await expect(db.query(`update public.campaign_kits set status = 'scheduled' where id = $1`, [id])).rejects.toThrow(/cannot move/);
    await expect(db.query(`update public.campaign_kits set status = 'approved', approved_via = 'clinician', approved_by = $2 where id = $1`, [id, s.ids.marketingA])).rejects.toThrow(/clinician of this practice/);
    await db.query(`update public.campaign_kits set status = 'approved', approved_via = 'clinician', approved_by = $2 where id = $1`, [id, s.ids.clinicianA]);
    await db.query(`update public.campaign_kits set status = 'scheduled' where id = $1`, [id]);
    // Sending back for review clears the approval.
    await db.query(`update public.campaign_kits set status = 'approved' where id = $1`, [id]);
    await db.query(`update public.campaign_kits set status = 'ready_for_review' where id = $1`, [id]);
    expect(await one(`select approved_by, approved_via from public.campaign_kits where id = $1`, [id])).toEqual({ approved_by: null, approved_via: null });
    await expect(db.query(`update public.campaign_kits set status = 'approved', approved_via = 'autopilot' where id = $1`, [id])).rejects.toThrow(/clinician of this practice/);
  });

  it("non-clinical kits may be approved by autopilot", async () => {
    const id = (await one<{ id: string }>(`insert into public.campaign_kits (practice_id, case_id, title, status) values ($1, $2, 'Meet the team', 'ready_for_review') returning id`, [s.practiceA, teamCase])).id;
    await expect(db.query(`update public.campaign_kits set status = 'approved' where id = $1`, [id])).rejects.toThrow(/who or what/);
    await db.query(`update public.campaign_kits set status = 'approved', approved_via = 'autopilot' where id = $1`, [id]);
  });

  it("are read-only for practices", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.campaign_kits set status = 'archived'`))).rejects.toThrow(/permission denied/);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.campaign_kits`))).rows).toHaveLength(0);
  });

  it("weekly case quota counts this week's kits against the cap", async () => {
    const q = (await as(user(s.ids.ownerA), (tx) => tx.query<{ q: { cap: number; used: number; remaining: number; paused: boolean } }>(`select public.case_quota($1) as q`, [s.practiceA]))).rows[0].q;
    expect(q.cap).toBe(5);
    expect(q.used).toBe(3);
    expect(q.remaining).toBe(2);
    expect(q.paused).toBe(false);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query<{ q: unknown }>(`select public.case_quota($1) as q`, [s.practiceA]))).rows[0].q).toBeNull();
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.practice_pipeline_settings set weekly_case_cap = 50`))).rejects.toThrow(/permission denied/);
  });

  it("every practice gets default pipeline settings", async () => {
    const p = (await one<{ id: string }>(`insert into public.practices (name, slug) values ('New Practice', 'new-practice') returning id`)).id;
    expect(await one(`select weekly_case_cap, paused from public.practice_pipeline_settings where practice_id = $1`, [p])).toEqual({ weekly_case_cap: 5, paused: false });
  });
});

describe("edit requests", () => {
  let kit: string;
  beforeAll(async () => {
    kit = (await one<{ id: string }>(`insert into public.campaign_kits (practice_id, title, is_clinical) values ($1, 'Hygiene tips', false) returning id`, [s.practiceA])).id;
  });

  it("practice creators can ask; the request is stamped with who asked", async () => {
    const r = await as(user(s.ids.marketingA), (tx) =>
      tx.query<{ requested_by: string; status: string }>(`insert into public.edit_requests (practice_id, kit_id, note) values ($1, $2, 'Softer headline please') returning requested_by, status`, [s.practiceA, kit]),
    );
    expect(r.rows[0]).toEqual({ requested_by: s.ids.marketingA, status: "open" });
  });

  it("cannot target another practice, forge status, or be read across practices", async () => {
    await expect(
      as(user(s.ids.ownerB), (tx) => tx.query(`insert into public.edit_requests (practice_id, kit_id, note) values ($1, $2, 'hello there')`, [s.practiceA, kit])),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(user(s.ids.ownerB), (tx) => tx.query(`insert into public.edit_requests (practice_id, kit_id, note) values ($1, $2, 'hello there')`, [s.practiceB, kit])),
    ).rejects.toThrow(/another practice/);
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.edit_requests (practice_id, kit_id, note, status) values ($1, $2, 'hello there', 'done')`, [s.practiceA, kit])),
    ).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.edit_requests set status = 'done'`))).rejects.toThrow(/permission denied/);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.edit_requests`))).rows).toHaveLength(0);
    expect((await as(user(s.ids.admin), (tx) => tx.query(`select id from public.edit_requests`))).rows).toHaveLength(1);
  });
});

describe("existing tables", () => {
  it("accept the new formats and link designs to cases and kits", async () => {
    const k = (await one<{ id: string }>(`insert into public.campaign_kits (practice_id, title, is_clinical) values ($1, 'GBP', false) returning id`, [s.practiceA])).id;
    await db.query(`insert into public.content_items (practice_id, format, topic, engine, body, kit_id) values ($1, 'gbp_post', 'Hygiene', 'library', '{}', $2)`, [s.practiceA, k]);
    await db.query(`insert into public.content_items (practice_id, format, topic, engine, body, kit_id) values ($1, 'follow_up_email', 'Hygiene', 'library', '{}', $2)`, [s.practiceA, k]);
    await expect(db.query(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'tiktok', 'x', 'library', '{}')`, [s.practiceA])).rejects.toThrow(/check/);
  });

  it("watermarks are border-only", async () => {
    await db.query(`update public.practice_brand_profiles set watermark_enabled = true, watermark_position = 'top_border' where practice_id = $1`, [s.practiceA]);
    await expect(db.query(`update public.practice_brand_profiles set watermark_position = 'center' where practice_id = $1`, [s.practiceA])).rejects.toThrow(/check/);
  });
});

describe("phase 2: push & job metadata", () => {
  it("keeps remote file ids and push secrets server-only, exposes push status", async () => {
    await expect(as(user(s.ids.admin), (tx) => tx.query(`select remote_file_id from public.ingestion_jobs`))).rejects.toThrow(/permission denied/);
    const r = await as(user(s.ids.admin), (tx) => tx.query(`select push_status, last_notification_at, push_expires_at from public.cloud_connections limit 1`));
    expect(r.rows[0]).toMatchObject({ push_status: "off" });
    await expect(as(user(s.ids.admin), (tx) => tx.query(`select * from public.ingestion_feed`))).rejects.toThrow(/permission denied/);
  });

  it("routes channel notifications by a unique channel id", async () => {
    await db.query(`update public.cloud_connections set webhook = '{"channelId":"chan-aaaa1111"}' where id = $1`, [founderConn]);
    await expect(db.query(`update public.cloud_connections set webhook = '{"channelId":"chan-aaaa1111"}' where id = $1`, [connA])).rejects.toThrow(/unique/);
    const r = await one<{ id: string }>(`select id from public.cloud_connections where webhook ->> 'channelId' = 'chan-aaaa1111'`);
    expect(r.id).toBe(founderConn);
  });

  it("records media metadata and parks videos at new", async () => {
    const r = await one<{ media_type: string; capture_source: string; enhancement_status: string; status: string }>(
      `insert into public.ingestion_jobs (practice_id, mapping_id, provider, trigger, remote_ref_hash, remote_file_id, media_type, capture_source, deferred_reason, hint_category, hint_tags)
       values ($1, $2, 'dropbox', 'webhook', $3, 'id:vid', 'video', 'mobile', 'video_pipeline', 'implants', '{implants,before}')
       returning media_type, capture_source, enhancement_status, status`,
      [s.practiceA, mapA, hash(50)],
    );
    expect(r).toEqual({ media_type: "video", capture_source: "mobile", enhancement_status: "pending", status: "new" });
    await expect(db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, media_type) values ($1, 'dropbox', 'poll', $2, 'audio')`, [s.practiceA, hash(51)])).rejects.toThrow(/check/);
  });

  it("caps retries and resets the retry schedule on retry", async () => {
    const id = (await one<{ id: string }>(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash) values ($1, 'dropbox', 'poll', $2) returning id`, [s.practiceA, hash(52)])).id;
    await db.query(`update public.ingestion_jobs set status = 'failed', error = 'x', next_attempt_at = now() where id = $1`, [id]);
    await db.query(`update public.ingestion_jobs set status = 'new' where id = $1`, [id]);
    expect(await one(`select attempts, next_attempt_at, error from public.ingestion_jobs where id = $1`, [id])).toEqual({ attempts: 1, next_attempt_at: null, error: null });
    await db.query(`update public.ingestion_jobs set status = 'failed' where id = $1`, [id]);
    await db.query(`update public.ingestion_jobs set attempts = 20 where id = $1`, [id]);
    await expect(db.query(`update public.ingestion_jobs set status = 'new' where id = $1`, [id])).rejects.toThrow(/all its retries/);
  });

  it("feeds the founder console with practice and folder names", async () => {
    const r = await db.query<{ practice_name: string; folder_name: string | null; ref_short: string }>(`select practice_name, folder_name, ref_short from public.ingestion_feed where media_type = 'video'`);
    expect(r.rows[0]).toMatchObject({ folder_name: "/Consented Cases" });
    expect(r.rows[0].ref_short).toHaveLength(8);
  });
});

describe("phase 3: derivatives, videos, consent attestation", () => {
  let asset: string;
  beforeAll(async () => {
    asset = (await one<{ id: string }>(
      `insert into public.media_assets (practice_id, source, original_path, status, sha256) values ($1, 'dropbox', $2, 'ready', 'sha-p3') returning id`,
      [s.practiceA, `${s.practiceA}/p3.jpg`],
    )).id;
  });

  const derive = (assetId: string, locked: boolean, practice = s.practiceA) =>
    db.query(`insert into public.media_derivatives (practice_id, asset_id, kind, storage_path, recipe) values ($1, $2, 'polished', 'x', $3)`, [practice, assetId, JSON.stringify({ version: 1, locked })]);

  it("allows tone-corrected derivatives on unlocked photos, one current per kind", async () => {
    await derive(asset, false);
    await expect(derive(asset, false)).rejects.toThrow(/unique/);
    await expect(derive(asset, false, s.practiceB)).rejects.toThrow(/another practice/);
  });

  it("retires tone-corrected derivatives when a photo becomes before/after evidence, and refuses new ones", async () => {
    await db.query(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids) values ($1, 'hygiene', $2)`, [s.practiceA, [asset]]);
    const r = await db.query<{ superseded_at: string | null }>(`select superseded_at from public.media_derivatives where asset_id = $1`, [asset]);
    expect(r.rows.every((x) => x.superseded_at !== null)).toBe(true);
    await expect(derive(asset, false)).rejects.toThrow(/never tone-corrected/);
    await derive(asset, true);
  });

  it("videos always have audio removed", async () => {
    await expect(db.query(`insert into public.media_videos (practice_id, audio_removed) values ($1, false)`, [s.practiceA])).rejects.toThrow(/check/);
    await db.query(`insert into public.media_videos (practice_id) values ($1)`, [s.practiceA]);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.media_videos`))).rows).toHaveLength(0);
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.media_videos`))).rows).toHaveLength(1);
  });

  it("job classification fields are validated", async () => {
    await expect(db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, case_ref) values ($1, 'dropbox', 'poll', $2, 'Jane Smith')`, [s.practiceA, hash(60)])).rejects.toThrow(/check/);
    await db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, case_ref, stage, classified_type, classified_by, classification_confidence, captured_at) values ($1, 'dropbox', 'poll', $2, 'case-12', 'before', 'bonding', 'vision', 0.91, now())`, [s.practiceA, hash(61)]);
  });

  it("clinicians record consent through the RPC; others can't; the old blanket attestation is retired", async () => {
    const c = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids, after_asset_ids, status) values ($1, 'bonding', '{}', '{}', 'needs_consent') returning id`, [s.practiceA])).id;
    const rec = `select public.record_case_consent($1, '{social}', false, current_date, null, null, 'v1', true) as s`;
    await expect(as(user(s.ids.marketingA), (tx) => tx.query(rec, [c]))).rejects.toThrow(/clinician or owner/);
    await expect(as(user(s.ids.ownerB), (tx) => tx.query(rec, [c]))).rejects.toThrow(/clinician or owner/);
    await expect(as(user(s.ids.clinicianA), (tx) => tx.query(`select public.attest_case_consent($1)`, [c]))).rejects.toThrow(/permission denied/);
    await as(user(s.ids.clinicianA), (tx) => tx.query(rec, [c]));
    expect(await one(`select status, consent_status, consent_attested_by from public.clinical_cases where id = $1`, [c])).toEqual({ status: "ready", consent_status: "recorded", consent_attested_by: s.ids.clinicianA });
  });
});

describe("phase 3: derivatives follow edits", () => {
  it("retires derivatives when the photo's crop/redaction changes", async () => {
    const a = (await one<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256) values ($1, 'upload', 'x', 'ready', 'sha-edit') returning id`, [s.practiceA])).id;
    await db.query(`insert into public.media_derivatives (practice_id, asset_id, kind, storage_path, recipe) values ($1, $2, 'polished', 'p', '{"version":1,"locked":false}')`, [s.practiceA, a]);
    await db.query(`update public.media_assets set edit_recipe = '{"redactions":[{"x":0,"y":0,"w":0.2,"h":0.1,"style":"block"}]}' where id = $1`, [a]);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.media_derivatives where asset_id = $1 and superseded_at is null`, [a])).n).toBe(0);
  });
});

describe("phase 4: kit creation is gated and capped", () => {
  let practice: string;
  let clin: string;
  beforeAll(async () => {
    practice = (await one<{ id: string }>(`insert into public.practices (name, slug) values ('Cap Practice', 'cap-practice') returning id`)).id;
    clin = (await one<{ id: string }>(`select id from auth.users limit 1`)).id;
    await db.query(`insert into public.practice_members (practice_id, user_id, role) values ($1, $2, 'clinician') on conflict do nothing`, [practice, s.ids.clinicianA]);
  });
  const start = (caseId: string | null, title = "Kit") =>
    db.query<{ id: string }>(`select public.start_campaign_kit($1, $2, $3, '{carousel,gbp_post}') as id`, [practice, caseId, title]);
  const newCase = async (type = "bonding", attest = true) => {
    const id = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids, after_asset_ids, status) values ($1, $2, '{}', '{}', 'collecting') returning id`, [practice, type])).id;
    if (attest && type !== "team_lifestyle") await grantConsent(practice, id, s.ids.clinicianA);
    await db.query(`update public.clinical_cases set status = $2 where id = $1`, [id, attest || type === "team_lifestyle" ? "ready" : "needs_consent"]);
    return id;
  };

  it("refuses a clinical case without consent, or one that isn't ready", async () => {
    const c = await newCase("bonding", false);
    await expect(start(c)).rejects.toThrow(/^consent:/);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.campaign_kits where practice_id = $1`, [practice])).n).toBe(0);
  });

  it("creates a kit for a consented case, marks the case generating, and won't make a second", async () => {
    const c = await newCase();
    const kit = (await start(c)).rows[0].id;
    expect(await one(`select status, is_clinical, origin from public.campaign_kits where id = $1`, [kit])).toEqual({ status: "generating", is_clinical: true, origin: "case" });
    expect((await one<{ status: string }>(`select status from public.clinical_cases where id = $1`, [c])).status).toBe("generating");
    await db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [c]);
    await expect(start(c)).rejects.toThrow(/already has a campaign/);
  });

  it("counts topic kits too and stops at the weekly cap with a clear reason", async () => {
    await db.query(`update public.practice_pipeline_settings set weekly_case_cap = 3 where practice_id = $1`, [practice]);
    await start(null, "Team");
    await start(await newCase("team_lifestyle"), "Team 2");
    await expect(start(await newCase())).rejects.toThrow(/^cap_reached: Weekly limit of 3 kits reached; resets/);
    const q = (await one<{ q: { used: number; remaining: number } }>(`select public.case_quota($1) as q`, [practice])).q;
    expect(q).toMatchObject({ used: 3, remaining: 0 });
  });

  it("failed kits give the slot back; the founder can raise the cap or pause", async () => {
    await db.query(`update public.campaign_kits set status = 'failed' where practice_id = $1 and title = 'Team'`, [practice]);
    await start(null, "After failure");
    await db.query(`update public.practice_pipeline_settings set weekly_case_cap = 10, paused = true where practice_id = $1`, [practice]);
    await expect(start(null)).rejects.toThrow(/^paused:/);
    await db.query(`update public.practice_pipeline_settings set paused = false where practice_id = $1`, [practice]);
    await start(null, "Unpaused");
  });

  it("only the server can start kits", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select public.start_campaign_kit($1, null, 'x', '{carousel}')`, [s.practiceA]))).rejects.toThrow(/permission denied/);
  });

  it("keeps designs and their kit in the same practice and case", async () => {
    const kit = (await start(null, "Topic")).rows[0].id;
    await expect(db.query(`insert into public.content_items (practice_id, format, topic, engine, body, kit_id) values ($1, 'carousel', 'Topic text', 'library', '{}', $2)`, [s.practiceB, kit])).rejects.toThrow(/different practices/);
    await db.query(`insert into public.content_items (practice_id, format, topic, engine, body, kit_id) values ($1, 'gbp_post', 'Topic text', 'library', '{}', $2)`, [practice, kit]);
    void clin;
  });
});
