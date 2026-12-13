import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
const dispatched: Array<{ name: string; data: Record<string, unknown> }> = [];
let listing: Array<{ id: string; name: string; size: number; createdAt: null; rev?: string; mimeType?: string }> = [];

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/jobs", () => ({
  dispatch: vi.fn(async (name: string, data: Record<string, unknown>) => {
    dispatched.push({ name, data });
    return "queued";
  }),
  registerInlineJob: vi.fn(),
}));
vi.mock("@/lib/cloud", () => ({ connectionToken: vi.fn(async () => ({ token: "t", provider: "dropbox", live: true })) }));
vi.mock("@/lib/autopilot", () => ({ runAutopilotForAsset: vi.fn(async () => "batch") }));
vi.mock("@/lib/media/process", () => ({
  ingestImage: vi.fn(async () => ({ assetId: "asset-1", duplicate: false })),
  readAsset: vi.fn(async () => ({ bytes: Buffer.from([1]), contentType: "image/jpeg" })),
}));
let gateOk = false;
vi.mock("@/lib/cases", () => ({
  placeInCase: vi.fn(async () => ({ id: "case-1" })),
  caseGate: vi.fn(async () => (gateOk ? { ok: true } : { ok: false, reason: "Waiting for patient consent." })),
}));
let kitResult: { ok: boolean; code?: string; message: string } = { ok: true, message: "ok" };
vi.mock("@/lib/kits", () => ({
  generateKitForCase: vi.fn(async () => kitResult),
  generatePendingKits: vi.fn(async () => 0),
}));
vi.mock("@/lib/polish", () => ({ polishAsset: vi.fn(async () => ({ outcome: "done" })) }));
vi.mock("@/lib/vision", () => ({ classifyPhoto: vi.fn(async () => null) }));
let ffmpeg: string | null = null;
vi.mock("@/lib/video", () => ({
  ffmpegPath: () => ffmpeg,
  processVideoFile: vi.fn(async () => ({ videoId: "v1", posterAssetId: "poster-1", durationS: 8 })),
}));
vi.mock("@/lib/media/connections", () => ({ source: () => ({ source: { download: async () => ({ bytes: new Uint8Array([1, 2, 3]) }) }, live: true }) }));
vi.mock("@chairside/media", async (orig) => {
  const actual = await orig<typeof import("@chairside/media")>();
  return { ...actual, watchOps: () => ({ listNewFiles: async () => ({ files: listing, cursor: "next-cursor" }) }) };
});

const { syncMapping, processJob, fileHints, nextAttemptAt, retryDueJobs, AUTO_RETRIES } = await import("../src/lib/ingest");

const PRACTICE = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  dispatched.length = 0;
  listing = [];
  gateOk = false;
  ffmpeg = null;
  db = fakeDb(
    {
      folder_mappings: [{ id: "map-1", practice_id: PRACTICE, connection_id: "conn-1", folder_id: "id:f", folder_name: "/Consented Cases", purpose: "clinical_cases", sync_cursor: null, file_count: 0, enabled: true, mapped_by: "u1", cloud_connections: { connected_by: "u1" } }],
      practice_pipeline_settings: [{ practice_id: PRACTICE, paused: false }],
      ingestion_jobs: [],
      media_assets: [{ id: "asset-1", title: null }],
    },
    { ingestion_jobs: ["practice_id", "remote_ref_hash"] },
  );
});

describe("syncMapping", () => {
  it("creates one job per file even when the webhook and the poll both see it", async () => {
    listing = [{ id: "id:A", name: "Bonding before PXL_20261210_101010.jpg", size: 80_000, createdAt: null, rev: "r1", mimeType: "image/jpeg" }];
    const first = await syncMapping("map-1", "webhook");
    const second = await syncMapping("map-1", "poll");
    expect(first).toMatchObject({ listed: 1, queued: 1 });
    expect(second).toMatchObject({ listed: 1, queued: 0 });
    expect(db.tables.ingestion_jobs).toHaveLength(1);
    expect(dispatched.filter((d) => d.name === "ingestion/job.process")).toHaveLength(1);
    expect(db.tables.folder_mappings[0]).toMatchObject({ sync_cursor: "next-cursor", file_count: 1, last_error: null });
  });

  it("never stores the file name, only derived hints and the provider file id", async () => {
    listing = [{ id: "id:B", name: "Jane Smith implants DSC_0042.JPG", size: 90_000, createdAt: null }];
    await syncMapping("map-1", "force_sync");
    const job = db.tables.ingestion_jobs[0];
    expect(JSON.stringify(job)).not.toMatch(/Jane|Smith/);
    expect(job).toMatchObject({ trigger: "force_sync", remote_file_id: "id:B", media_type: "photo", capture_source: "dslr", hint_category: "implants" });
    // The folder name contributes too; only derived values are kept.
    listing = [{ id: "id:C", name: "Case 0042 Invisalign before.HEIC", size: 90_000, createdAt: null }];
    await syncMapping("map-1", "poll");
    expect(db.tables.ingestion_jobs[1]).toMatchObject({ name_case_type: "invisalign", stage: "before", case_ref: "case-42" });
    expect(job.remote_ref_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("processes videos straight away when ffmpeg is configured", async () => {
    ffmpeg = "/usr/bin/ffmpeg";
    listing = [{ id: "id:V2", name: "smile reveal.mp4", size: 20_000_000, createdAt: null }];
    await syncMapping("map-1", "poll");
    expect(db.tables.ingestion_jobs[0]).toMatchObject({ media_type: "video", deferred_reason: null });
    expect(dispatched).toHaveLength(1);
  });

  it("holds videos for the video pipeline and skips junk", async () => {
    listing = [
      { id: "id:V", name: "clip.MOV", size: 50_000_000, createdAt: null },
      { id: "id:J", name: "notes.pdf", size: 50_000, createdAt: null },
      { id: "id:T", name: "tiny.jpg", size: 500, createdAt: null },
    ];
    const r = await syncMapping("map-1", "poll");
    expect(r).toMatchObject({ listed: 3, queued: 1, videos: 1 });
    expect(db.tables.ingestion_jobs[0]).toMatchObject({ media_type: "video", deferred_reason: "video_pipeline" });
    expect(dispatched).toHaveLength(0);
  });

  it("queues but doesn't process while a practice is paused", async () => {
    db.tables.practice_pipeline_settings[0].paused = true;
    listing = [{ id: "id:P", name: "a.jpg", size: 50_000, createdAt: null }];
    await syncMapping("map-1", "poll");
    expect(db.tables.ingestion_jobs[0]).toMatchObject({ deferred_reason: "paused" });
    expect(dispatched).toHaveLength(0);
  });

  it("records listing errors on the mapping instead of throwing", async () => {
    const cloud = await import("@/lib/cloud");
    vi.mocked(cloud.connectionToken).mockRejectedValueOnce(new Error("Cloud sign-in expired"));
    const r = await syncMapping("map-1", "poll");
    expect(r.error).toMatch(/expired/);
    expect(db.tables.folder_mappings[0].last_error).toMatch(/expired/);
  });
});

describe("processJob", () => {
  const job = (over: Record<string, unknown> = {}) => {
    const j: Record<string, unknown> = { id: "job-1", practice_id: PRACTICE, mapping_id: "map-1", provider: "dropbox", status: "new", attempts: 0, asset_id: null, remote_file_id: "id:A", media_type: "photo", hint_category: "bonding", hint_tags: ["bonding"], deferred_reason: null, capture_source: "unknown", name_case_type: "bonding", name_confidence: 0.85, stage: "before", case_ref: "case-12", classified_type: null, ...over };
    db.tables.ingestion_jobs.push(j);
    return j;
  };

  it("walks new → cleaned → classified → paired → done and queues enhancement", async () => {
    const j = job();
    const statuses: string[] = [];
    const orig = db.from.bind(db);
    db.from = (t: string) => {
      const b = orig(t);
      if (t === "ingestion_jobs") {
        const upd = b.update.bind(b);
        b.update = (p: Record<string, unknown>) => {
          if (p.status) statuses.push(String(p.status));
          return upd(p);
        };
      }
      return b;
    };
    expect(await processJob("job-1")).toEqual({ status: "done" });
    expect(statuses).toEqual(["cleaned", "classified", "paired", "done"]);
    expect(j).toMatchObject({ asset_id: "asset-1", enhancement_status: "done", classified_type: "bonding", classified_by: "name", stage: "before", case_id: "case-1" });
    expect(db.tables.media_assets[0]).toMatchObject({ title: "Composite bonding photo" });
    const cases = await import("@/lib/cases");
    expect(vi.mocked(cases.placeInCase)).toHaveBeenLastCalledWith(expect.objectContaining({ caseType: "bonding", caseRef: "case-12", assetId: "asset-1" }));
  });

  it("holds the campaign at the consent gate, and generates the kit once it's open", async () => {
    const kits = await import("@/lib/kits");
    vi.mocked(kits.generateKitForCase).mockClear();
    job();
    await processJob("job-1");
    expect(kits.generateKitForCase).not.toHaveBeenCalled();
    gateOk = true;
    job({ id: "job-2", remote_file_id: "id:B" });
    await processJob("job-2");
    expect(kits.generateKitForCase).toHaveBeenCalledWith("case-1");
  });

  it("marks the file as held by the weekly limit when the cap is reached", async () => {
    gateOk = true;
    kitResult = { ok: false, code: "cap_reached", message: "Weekly limit of 5 kits reached" };
    const j = job();
    expect(await processJob("job-1")).toEqual({ status: "done" });
    expect(j.deferred_reason).toBe("cap_reached");
    kitResult = { ok: true, message: "ok" };
  });

  it("uses image recognition when available and records it", async () => {
    const vision = await import("@/lib/vision");
    vi.mocked(vision.classifyPhoto).mockResolvedValueOnce({ caseType: "bonding", confidence: 0.8, clinical: true, stage: null, facesVisible: true });
    const j = job({ stage: null });
    await processJob("job-1");
    expect(j).toMatchObject({ classified_by: "vision", faces_visible: true });
    expect(Number(j.classification_confidence)).toBeGreaterThan(0.9);
  });

  it("records the polish outcome without failing the job when polish fails", async () => {
    const polish = await import("@/lib/polish");
    vi.mocked(polish.polishAsset).mockResolvedValueOnce({ outcome: "failed", error: "boom" });
    const j = job();
    expect(await processJob("job-1")).toEqual({ status: "done" });
    expect(j.enhancement_status).toBe("failed");
  });

  it("captures the error and schedules a backoff retry", async () => {
    const proc = await import("@/lib/media/process");
    vi.mocked(proc.ingestImage).mockRejectedValueOnce(new Error("Couldn't process that image."));
    const j = job();
    expect(await processJob("job-1")).toMatchObject({ status: "failed", error: "Couldn't process that image." });
    expect(j.status).toBe("failed");
    expect(Date.parse(String(j.next_attempt_at))).toBeGreaterThan(Date.now());
  });

  it("resumes from the step it stopped at", async () => {
    const proc = await import("@/lib/media/process");
    vi.mocked(proc.ingestImage).mockClear();
    job({ status: "classified", asset_id: "asset-1" });
    expect(await processJob("job-1")).toEqual({ status: "done" });
    expect(proc.ingestImage).not.toHaveBeenCalled();
  });

  it("only retries automatically while attempts remain; a manual retry claims the job", async () => {
    const j = job({ status: "failed", attempts: AUTO_RETRIES });
    expect(await processJob("job-1")).toEqual({ status: "failed" });
    expect(await processJob("job-1", { manual: true })).toEqual({ status: "done" });
    expect(j.attempts).toBe(AUTO_RETRIES);
    expect(j.status).toBe("done");
  });

  it("parks videos without ffmpeg and processes them once it's configured", async () => {
    const v = job({ id: "job-v", media_type: "video", deferred_reason: null });
    expect(await processJob("job-v")).toEqual({ status: "new" });
    expect(v.deferred_reason).toBe("video_pipeline");
    ffmpeg = "/usr/bin/ffmpeg";
    expect(await processJob("job-v")).toEqual({ status: "done" });
    expect(v).toMatchObject({ asset_id: "poster-1", enhancement_status: "done", status: "done" });
  });

  it("leaves finished jobs alone", async () => {
    job({ id: "job-d", status: "done" });
    expect(await processJob("job-d")).toEqual({ status: "done" });
  });

  it("re-dispatches failed jobs that are due", async () => {
    job({ id: "job-r", status: "failed", attempts: 1, next_attempt_at: new Date(Date.now() - 1000).toISOString() });
    job({ id: "job-later", status: "failed", attempts: 1, next_attempt_at: new Date(Date.now() + 600_000).toISOString() });
    expect(await retryDueJobs()).toBe(1);
    expect(dispatched).toEqual([{ name: "ingestion/job.process", data: { jobId: "job-r" } }]);
  });
});

describe("helpers", () => {
  it("backs off 1, 5, 30 minutes and then stops", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(nextAttemptAt(0, now)).toBe("2026-12-10T12:01:00.000Z");
    expect(nextAttemptAt(1, now)).toBe("2026-12-10T12:05:00.000Z");
    expect(nextAttemptAt(2, now)).toBe("2026-12-10T12:30:00.000Z");
    expect(nextAttemptAt(3, now)).toBeNull();
  });

  it("derives hints from the name", () => {
    expect(fileHints({ name: "IMG_1234.HEIC", mimeType: "image/heic" })).toMatchObject({ media_type: "photo", capture_source: "mobile" });
    expect(fileHints({ name: "whitening after.mp4", mimeType: "video/mp4" })).toMatchObject({ media_type: "video", hint_category: "whitening" });
  });
});
